"""
Acceptance tests: replays every scenario of clinical_scenarios.json through the risk engine,
exactly as the app would (one call per new 5-min reading, last 2 h of data), and checks the
behaviour against the scenario's 'expected' field. Each scenario is repeated with several noise seeds.

Usage: python tests/run_scenarios.py [--seeds 10]
"""
import argparse
import json
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "ai_service"))
from rpm.engine import Engine  # noqa: E402

KEY = {"heart_rate": "hr", "respiratory_rate": "rr", "spo2": "spo2", "temperature": "temp"}
RANK = {"no_signal": -1, "low": 0, "medium": 1, "high": 2}
T0 = datetime(2026, 11, 30, 8, 0, tzinfo=timezone.utc)


def generate(sc, spec, rng):
    dt = spec["sample_interval_min"]
    ts = np.arange(0, sc["duration_min"] + 1, dt)
    kf = sc["keyframes"]
    series = {}
    for name, vs in spec["vitals"].items():
        x = np.interp(ts, [k["t"] for k in kf], [k[name] for k in kf])
        sd = np.full(len(ts), vs["noise_sd"])
        no = sc.get("noise_override")
        if no and name in no:
            sd[ts >= no["from_t"]] = no[name]
        x = x + rng.normal(0, 1, len(ts)) * sd
        for sp in sc.get("spikes", []):
            if name in sp:
                x[ts == sp["t"]] = sp[name]
        x = np.clip(np.round(x, vs["decimals"]), vs["min"], vs["max"])
        x = x.astype(object)
        for g in sc.get("gaps", []):
            if name in g["vitals"]:
                x[(ts >= g["from_t"]) & (ts < g["to_t"])] = None
        series[KEY[name]] = x
    rows = []
    for i, t in enumerate(ts):
        r = {"time": (T0 + timedelta(minutes=int(t))).isoformat()}
        for v in series:
            val = series[v][i]
            r[v] = None if val is None else float(val)
        rows.append((int(t), r))
    return rows


def hypothermic_variant(sc):
    v = json.loads(json.dumps(sc))
    v["id"], v["name"] = "sepsis_hypothermic", "Progressive sepsis, hypothermic variant"
    n = len(v["keyframes"]) - 1
    for i, k in enumerate(v["keyframes"]):
        k["temperature"] = round(36.8 - 1.4 * i / n, 1)
    v["expected"] = v["variants"]["hypothermic"]
    return v


def run(engine, rows):
    out = []
    for i, (t, _) in enumerate(rows):
        window = [r for tt, r in rows[: i + 1] if tt > t - 120]
        res = engine.assess("sim", window)
        out.append((t, res["level"], res["news2"], res["risk_score"], res["reasons"]))
    return out


def first(levels, at_least):
    for t, lv, *_ in levels:
        if RANK[lv] >= RANK[at_least]:
            return t
    return None


def check(sid, lv):
    """Pass criteria derived from each scenario's 'expected' text (±30 min tolerance; earlier warning allowed)."""
    fm, fh = first(lv, "medium"), first(lv, "high")
    mx = max(RANK[x[1]] for x in lv)
    in_range = lambda x, lo, hi: x is not None and lo <= x <= hi
    if sid in ("stable", "motion_artifact", "transient_fever"):
        return mx == 0, "nunca alertou" if mx == 0 else f"alertou em t={fm}"
    if sid == "signal_loss":
        # SpO2-only dropout (30-60) keeps the clinical tier; full dropout (80-100) is "no_signal"
        nosig = [t for t, l, *_ in lv if l == "no_signal"]
        ok = mx <= 0 and not any(35 <= t <= 60 for t in nosig) and any(80 <= t <= 100 for t in nosig)
        return ok, f"'sem sinal' em {len(nosig)} leituras, sem alerta clínico" if ok else f"max={mx}, no_signal em {nosig}"
    exp = {"sepsis": (240, 360), "sepsis_hypothermic": (None, None), "respiratory_failure": (120, 240),
           "heart_failure": (None, 120), "opioid_respiratory_depression": (120, 180),
           "sepsis_recovery": (None, 300)}
    if sid in exp:
        em, eh = exp[sid]
        ok = True
        if em is not None:
            ok &= in_range(fm, em - 90, em + 30)
        if eh is not None:
            ok &= in_range(fh, eh - 90, eh + 30)
        if sid == "sepsis_hypothermic":
            ok = fm is not None
        if sid == "sepsis_recovery":
            ok &= lv[-1][1] == "low"
        return ok, f"médio em t={fm}, alto em t={fh}" + (f", final={lv[-1][1]}" if sid == "sepsis_recovery" else "")
    if sid == "hemorrhage":
        return fm is not None, f"primeiro alerta em t={fm}, NEWS2 máx={max(x[2] or 0 for x in lv)}"
    if sid == "atrial_fibrillation_rvr":
        return in_range(fm, 45, 60), f"médio em t={fm} (salto em t=35)"
    return False, "sem critério"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--seeds", type=int, default=10)
    ap.add_argument("--scenarios", default=str(ROOT / "tests" / "clinical_scenarios.json"))
    a = ap.parse_args()
    spec = json.loads(Path(a.scenarios).read_text())
    engine = Engine(ROOT / "ai_service" / "model")
    scs = []
    for sc in spec["scenarios"]:
        scs.append(sc)
        if sc["id"] == "sepsis":
            scs.append(hypothermic_variant(sc))

    lines = ["| # | Cenário | Esperado | Resultado (seed 0) | Passou |", "|---|---|---|---|---|"]
    summary = []
    example = {}
    for n, sc in enumerate(scs, 1):
        passes, detail0 = 0, ""
        for s in range(a.seeds):
            lv = run(engine, generate(sc, spec, np.random.default_rng(s)))
            ok, detail = check(sc["id"], lv)
            passes += ok
            if s == 0:
                detail0 = detail
                example[sc["id"]] = lv
        summary.append((sc["id"], passes))
        lines.append(f"| {n} | {sc['name']} | {sc['expected']} | {detail0} | {passes}/{a.seeds} |")
        print(f"{sc['id']:32s} {passes}/{a.seeds}  {detail0}")
    total = sum(p for _, p in summary)
    lines.append(f"\n**Total: {total}/{a.seeds * len(scs)} execuções ({len(scs)} cenários × {a.seeds} sementes de ruído).**")
    out = ROOT / "training" / "results"
    out.mkdir(parents=True, exist_ok=True)
    (out / "scenario_results.md").write_text("\n".join(lines) + "\n")
    (out / "scenario_timeline_seed0.json").write_text(json.dumps(
        {k: [{"t": t, "level": l, "news2": nw, "risk": r, "factors": f} for t, l, nw, r, f in v]
         for k, v in example.items()}, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
