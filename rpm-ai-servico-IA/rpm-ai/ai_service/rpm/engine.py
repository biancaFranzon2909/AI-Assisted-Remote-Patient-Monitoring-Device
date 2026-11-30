"""Risk engine: combines the ML model, the partial NEWS2 and the HR trend rule,
with signal-quality filtering and a 15-minute persistence rule."""
import json
from pathlib import Path

import lightgbm as lgb
import numpy as np
import pandas as pd

from .pipeline import HR_TREND_BPM, PERSIST, VITALS, feature_frame, news2_band, to_grid

LEVELS = {0: "baixo", 1: "medio", 2: "alto"}
NAMES_PT = {"hr": "FC", "rr": "FR", "spo2": "SpO2", "temp": "temperatura"}


class Engine:
    def __init__(self, model_dir: Path):
        self.booster = lgb.Booster(model_file=str(model_dir / "model.txt"))
        meta = json.loads((model_dir / "meta.json").read_text())
        self.features = meta["features"]
        self.thr_med = meta["thresholds"]["medium"]
        self.thr_high = meta["thresholds"]["high"]

    def _model_band(self, p: np.ndarray) -> np.ndarray:
        return np.where(p >= self.thr_high, 2, np.where(p >= self.thr_med, 1, 0))

    def assess(self, patient_id: str, readings: list[dict]) -> dict:
        if not readings:
            return self._no_signal(patient_id, list(VITALS), 0, "nenhuma leitura recebida")
        grid = to_grid(readings)
        f = feature_frame(grid)
        discarded = int(f.attrs["discarded"].sum())

        last_raw = grid.iloc[-1]
        missing = [v for v in VITALS if pd.isna(last_raw[v])]
        if missing:
            return self._no_signal(patient_id, missing, discarded, "sensor sem leitura")
        if len(grid) < PERSIST:
            return self._no_signal(patient_id, [], discarded, "aguardando 15 min de dados")

        p = self.booster.predict(f[self.features])
        model_band = self._model_band(p)
        nb = news2_band(f["news2"], f["news2_red"].astype(bool)).fillna(0).astype(int).values
        trend = (f["hr_delta_2h"].fillna(0).values >= HR_TREND_BPM).astype(int)
        combined = np.maximum.reduce([model_band, nb, trend])
        level = self._hysteresis(combined)

        now = f.iloc[-1]
        drivers = {"modelo": LEVELS[int(model_band[-PERSIST:].min())], "news2": LEVELS[int(nb[-PERSIST:].min())],
                   "tendencia_fc": bool(trend[-PERSIST:].min())}
        return {
            "patient_id": patient_id,
            "level": LEVELS[level],
            "risk": round(float(p[-1]), 3),
            "news2": None if pd.isna(now["news2"]) else int(now["news2"]),
            "factors": self._factors(now, drivers, level),
            "drivers": drivers,
            "discarded_readings": discarded,
            "missing": [],
        }

    @staticmethod
    def _hysteresis(combined: np.ndarray) -> int:
        """Replays the window: the level only goes UP after 15 min sustained above it and only goes
        DOWN after 15 min sustained below it. Stateless across calls (rebuilt from the data each time),
        it prevents both one-off alarms and an alert that flickers on and off."""
        state = int(combined[:PERSIST].min())
        for i in range(PERSIST, len(combined) + 1):
            last = combined[i - PERSIST:i]
            if last.min() > state:
                state = int(last.min())
            elif last.max() < state:
                state = int(last.max())
        return state

    @staticmethod
    def _no_signal(pid, missing, discarded, reason):
        return {"patient_id": pid, "level": "sem_sinal", "risk": None, "news2": None,
                "factors": [reason + (": " + ", ".join(NAMES_PT[m] for m in missing) if missing else "")],
                "drivers": None, "discarded_readings": discarded, "missing": missing}

    @staticmethod
    def _factors(now, drivers, level) -> list[str]:
        out = []
        if drivers["tendencia_fc"]:
            out.append(f"FC subiu {now['hr_delta_2h']:.0f} bpm nas últimas 2 h")
        checks = [
            ("s_rr", "rr", "FR alterada", "/min", 0),
            ("s_spo2", "spo2", "SpO2 baixa", "%", 0),
            ("s_hr", "hr", "FC alterada", " bpm", 0),
            ("s_temp", "temp", "temperatura alterada", " °C", 1),
        ]
        for s, v, txt, unit, dec in sorted(checks, key=lambda c: -(now[c[0]] if pd.notna(now[c[0]]) else 0)):
            if pd.notna(now[s]) and now[s] >= 2:
                out.append(f"{txt} ({now[v + '_last']:.{dec}f}{unit})")
        for v, thr, word in (("rr", 2, "subindo"), ("spo2", -1, "caindo"), ("hr", 8, "subindo")):
            sl = now.get(f"{v}_slope_1h")
            if pd.notna(sl) and ((thr > 0 and sl >= thr) or (thr < 0 and sl <= thr)):
                out.append(f"{NAMES_PT[v]} {word} na última hora")
        if drivers["modelo"] != "baixo" and level > 0 and not out:
            out.append("padrão de risco identificado pelo modelo nas últimas 2 h")
        return out[:3] if level > 0 else []
