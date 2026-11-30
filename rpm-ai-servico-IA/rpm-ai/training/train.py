"""
Train and evaluate the deterioration model on the eICU-CRD Demo (v2.0.1).

Usage:  python training/train.py --data <folder with vitalPeriodic.csv.gz, patient.csv.gz, nurseCharting.csv.gz>
Writes: ai_service/model/model.txt, ai_service/model/meta.json, training/results/*
"""
import argparse
import json
import sys
from pathlib import Path

import lightgbm as lgb
import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
from sklearn.metrics import average_precision_score, precision_recall_curve, roc_auc_score, roc_curve
from sklearn.model_selection import GroupShuffleSplit

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "ai_service"))
from rpm.pipeline import VITALS, feature_frame  # noqa: E402

HORIZON = 48        # 4 h ahead (5-min samples)
EPISODE_MIN_LEN = 6  # NEWS2 >= 7 sustained for 30 min = deterioration episode
STEP = 12           # one prediction point per hour
SEED = 42


def load(data: Path):
    v = pd.read_csv(data / "vitalPeriodic.csv.gz",
                    usecols=["patientunitstayid", "observationoffset", "heartrate", "respiration", "sao2", "temperature"])
    v = v.rename(columns={"heartrate": "hr", "respiration": "rr", "sao2": "spo2", "temperature": "temp"})
    v["t"] = (v.observationoffset / 5).round().astype(int)
    v = v.groupby(["patientunitstayid", "t"])[VITALS].mean().reset_index()

    # Temperature is sparse in vitalPeriodic (~7%); complement with nurse-charted temperature (Celsius)
    n = pd.read_csv(data / "nurseCharting.csv.gz",
                    usecols=["patientunitstayid", "nursingchartoffset", "nursingchartcelltypevalname", "nursingchartvalue"])
    n = n[n.nursingchartcelltypevalname == "Temperature (C)"].copy()
    n["temp_n"] = pd.to_numeric(n.nursingchartvalue, errors="coerce")
    n["t"] = (n.nursingchartoffset / 5).round().astype(int)
    n = n.groupby(["patientunitstayid", "t"]).temp_n.mean().reset_index()

    p = pd.read_csv(data / "patient.csv.gz", usecols=["patientunitstayid", "unitdischargeoffset", "unitdischargestatus"])
    return v, n, p


def build_stay(stay_id, vs, ns, death_t):
    t0, t1 = vs.t.min(), vs.t.max()
    grid = pd.DataFrame(index=pd.RangeIndex(t0, t1 + 1, name="t"))
    grid = grid.join(vs.set_index("t")[VITALS])
    if ns is not None and len(ns):
        tn = ns.set_index("t").temp_n.reindex(grid.index)
        grid["temp"] = grid["temp"].fillna(tn)
    # acquisition gaps in the eICU feed: short carry-forward (temp is charted manually every 1-4 h)
    grid[["hr", "rr", "spo2"]] = grid[["hr", "rr", "spo2"]].ffill(limit=2)
    grid["temp"] = grid["temp"].ffill(limit=48)

    f = feature_frame(grid.reset_index(drop=True))
    f.index = grid.index
    news = f["news2"]

    # deterioration episodes: NEWS2 >= 7 sustained for >= 30 min
    high = (news >= 7).astype(int).values
    onset = np.zeros(len(high), bool)
    run = 0
    for i, h in enumerate(high):
        run = run + 1 if h else 0
        if run == EPISODE_MIN_LEN:
            onset[i - EPISODE_MIN_LEN + 1] = True
    event_idx = list(np.flatnonzero(onset))
    if death_t is not None and t0 <= death_t <= t1 + HORIZON:
        event_idx.append(min(death_t - t0, len(high) + HORIZON))
    events = np.array(sorted(event_idx))

    rows = []
    idx = np.arange(len(grid))
    in_high = pd.Series(high, index=grid.index).rolling(EPISODE_MIN_LEN, min_periods=1).max().values
    hr_cov = grid["hr"].notna().rolling(24, min_periods=1).mean().values
    for i in idx[24::STEP]:
        if in_high[i] or news.iloc[i] >= 7 or hr_cov[i] < 0.5:
            continue  # already deteriorated / not enough signal: not a prediction point
        future = events[(events > i) & (events <= i + HORIZON)]
        rows.append({"stay": stay_id, "i": i, "label": int(len(future) > 0),
                     "lead_to_event": int(future[0] - i) if len(future) else -1})
    if not rows:
        return None
    pts = pd.DataFrame(rows)
    X = f.iloc[pts.i.values].reset_index(drop=True)
    return pd.concat([pts, X], axis=1)


def metrics_at(y, flag, stay, days):
    tp = int(((flag == 1) & (y == 1)).sum())
    fp = int(((flag == 1) & (y == 0)).sum())
    return {"sensitivity": tp / max(1, int(y.sum())), "ppv": tp / max(1, tp + fp),
            "false_alerts_per_patient_day": fp / days, "alerts_per_patient_day": (tp + fp) / days}


def lead_time(df, flag):
    """Mean hours of warning for events that were caught: earliest flagged hour before each event."""
    d = df.assign(flag=flag)
    d = d[d.label == 1]
    d["event_i"] = d.i + d.lead_to_event
    caught = d[d.flag == 1].groupby(["stay", "event_i"]).lead_to_event.max()
    total = d.groupby(["stay", "event_i"]).size()
    return float(caught.mean() * 5 / 60) if len(caught) else 0.0, len(caught) / max(1, len(total))


def boot_ci(y, s, groups, fn, n=200):
    rng = np.random.default_rng(SEED)
    ug = np.unique(groups)
    pos = {g: np.flatnonzero(groups == g) for g in ug}
    vals = []
    for _ in range(n):
        ix = np.concatenate([pos[g] for g in rng.choice(ug, len(ug))])
        if y[ix].min() == y[ix].max():
            continue
        vals.append(fn(y[ix], s[ix]))
    return [float(np.percentile(vals, 2.5)), float(np.percentile(vals, 97.5))]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", required=True, type=Path)
    a = ap.parse_args()
    out_model = ROOT / "ai_service" / "model"
    out_res = ROOT / "training" / "results"
    out_model.mkdir(parents=True, exist_ok=True)
    out_res.mkdir(parents=True, exist_ok=True)

    v, n, p = load(a.data)
    death = {r.patientunitstayid: int(round(r.unitdischargeoffset / 5))
             for r in p.itertuples() if r.unitdischargestatus == "Expired"}
    ng = dict(tuple(n.groupby("patientunitstayid")))
    parts = []
    for sid, vs in v.groupby("patientunitstayid"):
        r = build_stay(sid, vs, ng.get(sid), death.get(sid))
        if r is not None:
            parts.append(r)
    D = pd.concat(parts, ignore_index=True)
    feats = [c for c in D.columns if c not in ("stay", "i", "label", "lead_to_event")]
    print(f"prediction points: {len(D)}, stays: {D.stay.nunique()}, positive rate: {D.label.mean():.3f}")

    # patient-level split: 70% train (of which 20% validation for thresholds), 30% test
    g1 = GroupShuffleSplit(1, test_size=0.3, random_state=SEED)
    tr_i, te_i = next(g1.split(D, groups=D.stay))
    TR, TE = D.iloc[tr_i], D.iloc[te_i]
    g2 = GroupShuffleSplit(1, test_size=0.2, random_state=SEED)
    fit_i, val_i = next(g2.split(TR, groups=TR.stay))
    FIT, VAL = TR.iloc[fit_i], TR.iloc[val_i]

    params = dict(n_estimators=400, learning_rate=0.03, num_leaves=15, min_child_samples=50,
                  subsample=0.8, subsample_freq=1, colsample_bytree=0.8, reg_lambda=1.0,
                  is_unbalance=True, random_state=SEED, verbose=-1)
    m = lgb.LGBMClassifier(**params).fit(FIT[feats], FIT.label)

    # thresholds chosen on validation, never on test
    pv = m.predict_proba(VAL[feats])[:, 1]
    news_val_flag = ((VAL.news2 >= 5) | (VAL.news2_red == 1)).astype(int).values
    target_sens = news_val_flag[VAL.label.values == 1].mean()
    thr_med = float(np.quantile(pv[VAL.label.values == 1], 1 - target_sens))
    prec, rec, thr = precision_recall_curve(VAL.label, pv)
    ok = np.flatnonzero(prec[:-1] >= 0.5)
    thr_high = float(thr[ok[0]]) if len(ok) else float(np.quantile(pv, 0.99))
    thr_high = max(thr_high, thr_med + 1e-6)

    # final model on the whole training set
    m = lgb.LGBMClassifier(**params).fit(TR[feats], TR.label)
    pt = m.predict_proba(TE[feats])[:, 1]
    y = TE.label.values
    groups = TE.stay.values
    news_score = TE.news2.fillna(0).values + 0.5 * TE.news2_red.values  # red parameter breaks ties upward
    days = len(TE) / 24.0  # one prediction point per hour

    res = {
        "dataset": {"prediction_points": int(len(D)), "stays": int(D.stay.nunique()),
                    "positive_rate": float(D.label.mean()),
                    "train_stays": int(TR.stay.nunique()), "test_stays": int(TE.stay.nunique()),
                    "test_points": int(len(TE)), "test_positives": int(y.sum())},
        "auroc": {"model": float(roc_auc_score(y, pt)), "news2": float(roc_auc_score(y, news_score)),
                  "model_ci95": boot_ci(y, pt, groups, roc_auc_score),
                  "news2_ci95": boot_ci(y, news_score, groups, roc_auc_score)},
        "auprc": {"model": float(average_precision_score(y, pt)), "news2": float(average_precision_score(y, news_score)),
                  "model_ci95": boot_ci(y, pt, groups, average_precision_score),
                  "news2_ci95": boot_ci(y, news_score, groups, average_precision_score)},
    }
    news_flag = ((TE.news2 >= 5) | (TE.news2_red == 1)).astype(int).values
    model_flag = (pt >= thr_med).astype(int)
    res["operating_point"] = {
        "description": "NEWS2 partial >= 5 or any red parameter (clinical 'urgent review' trigger) vs model "
                       "threshold set on validation to match NEWS2 sensitivity",
        "news2": metrics_at(y, news_flag, groups, days),
        "model": metrics_at(y, model_flag, groups, days),
    }
    for k, fl in (("news2", news_flag), ("model", model_flag)):
        lt, frac = lead_time(TE, fl)
        res["operating_point"][k]["mean_lead_time_hours"] = lt
        res["operating_point"][k]["events_caught_fraction"] = frac
    res["thresholds"] = {"medium": thr_med, "high": thr_high}

    imp = pd.Series(m.booster_.feature_importance("gain"), index=feats).sort_values(ascending=False)
    res["top_features"] = [[k, round(float(x) / imp.sum(), 4)] for k, x in imp.head(10).items()]

    (out_res / "metrics.json").write_text(json.dumps(res, indent=2))
    m.booster_.save_model(str(out_model / "model.txt"))
    (out_model / "meta.json").write_text(json.dumps(
        {"features": feats, "thresholds": res["thresholds"], "horizon_hours": HORIZON * 5 / 60,
         "trained_on": "eICU-CRD Demo v2.0.1", "auroc_test": res["auroc"]["model"]}, indent=2))

    # figures
    fig, ax = plt.subplots(1, 2, figsize=(10, 4.2))
    for s, lab, col in ((pt, "Model (LightGBM)", "#2a6fdb"), (news_score, "Partial NEWS2", "#9a9a9a")):
        fpr, tpr, _ = roc_curve(y, s)
        ax[0].plot(fpr, tpr, color=col, label=f"{lab}  AUROC {roc_auc_score(y, s):.2f}")
        pr, rc, _ = precision_recall_curve(y, s)
        ax[1].plot(rc, pr, color=col, label=f"{lab}  AUPRC {average_precision_score(y, s):.2f}")
    ax[0].plot([0, 1], [0, 1], ls=":", color="#cccccc")
    ax[0].set(xlabel="False positive rate", ylabel="Sensitivity", title="ROC (test patients)")
    ax[1].axhline(y.mean(), ls=":", color="#cccccc")
    ax[1].set(xlabel="Sensitivity (recall)", ylabel="Precision (PPV)", title="Precision-recall (test patients)")
    for x in ax:
        x.legend(loc="lower right" if x is ax[0] else "upper right", frameon=False, fontsize=9)
        x.spines[["top", "right"]].set_visible(False)
    fig.tight_layout()
    fig.savefig(out_res / "roc_pr.png", dpi=160)
    print(json.dumps(res, indent=2))


if __name__ == "__main__":
    main()
