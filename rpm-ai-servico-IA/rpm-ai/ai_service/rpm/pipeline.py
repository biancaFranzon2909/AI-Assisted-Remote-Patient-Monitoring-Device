"""
Shared signal pipeline: used IDENTICALLY by training (train.py) and by the
/predict service (app.py), so the model always sees features computed the same way.

Input: a regular 5-minute grid of vitals (hr, rr, spo2, temp), NaN = missing.
"""
import numpy as np
import pandas as pd

VITALS = ["hr", "rr", "spo2", "temp"]
SAMPLE_MIN = 5

# Physiologically valid ranges (same as clinical_scenarios.json)
VALID = {"hr": (20, 250), "spo2": (50, 100), "rr": (3, 70), "temp": (30, 43)}

# Signal-quality: a raw value is a spike if it deviates from the local median by more than this
SPIKE_TOL = {"hr": 25, "spo2": 6, "rr": 8, "temp": 1.0}

WIN_1H = 12  # samples
WIN_2H = 24
PERSIST = 3  # samples (15 min) a level must be sustained before escalating
HR_TREND_BPM = 25  # HR rise over the 2 h window that triggers a trend alert


# ---------------------------------------------------------------- cleaning / SQI
def clean(grid: pd.DataFrame) -> tuple[pd.DataFrame, pd.Series]:
    """Range check + median-of-3 de-spiking.
    Returns the smoothed grid and, per row, how many raw readings were discarded."""
    out = grid.copy()
    discarded = pd.Series(0, index=grid.index)
    for v in VITALS:
        x = grid[v].astype(float)
        lo, hi = VALID[v]
        bad_range = x.notna() & ((x < lo) | (x > hi))
        x = x.mask(bad_range)
        med = x.rolling(3, min_periods=1).median()
        spike = x.notna() & med.notna() & ((x - med).abs() > SPIKE_TOL[v])
        discarded += (bad_range | spike).astype(int)
        # the smoothed value is the rolling median: an isolated 1-sample spike never survives
        smoothed = med.where(x.notna() | med.notna())
        smoothed = smoothed.where(grid[v].notna())  # a missing reading stays missing (never 0)
        out[v] = smoothed
    return out, discarded


# ---------------------------------------------------------------- partial NEWS2
def _score_rr(x):
    return np.select([x <= 8, x <= 11, x <= 20, x <= 24, x >= 25], [3, 1, 0, 2, 3], default=np.nan)


def _score_spo2(x):
    return np.select([x <= 91, x <= 93, x <= 95, x >= 96], [3, 2, 1, 0], default=np.nan)


def _score_temp(x):
    return np.select([x <= 35.0, x <= 36.0, x <= 38.0, x <= 39.0, x > 39.0], [3, 1, 0, 1, 2], default=np.nan)


def _score_hr(x):
    return np.select([x <= 40, x <= 50, x <= 90, x <= 110, x <= 130, x > 130], [3, 1, 0, 1, 2, 3], default=np.nan)


def news2_partial(df: pd.DataFrame) -> pd.DataFrame:
    """Partial NEWS2 using only the 4 wearable vitals (no BP, consciousness, supplemental O2).
    Values are rounded the way they are charted before scoring."""
    s = pd.DataFrame(index=df.index)
    s["s_rr"] = _score_rr(df["rr"].round().values)
    s["s_spo2"] = _score_spo2(df["spo2"].round().values)
    s["s_temp"] = _score_temp(df["temp"].round(1).values)
    s["s_hr"] = _score_hr(df["hr"].round().values)
    s["news2"] = s[["s_rr", "s_spo2", "s_temp", "s_hr"]].sum(axis=1, min_count=3)
    s["news2_red"] = (s[["s_rr", "s_spo2", "s_temp", "s_hr"]] == 3).any(axis=1)
    return s


def news2_band(news2: pd.Series, red: pd.Series) -> pd.Series:
    """0 = low (0-4), 1 = medium (5-6 or any single parameter scoring 3), 2 = high (>=7)."""
    band = pd.Series(0, index=news2.index)
    band[(news2 >= 5) | red] = 1
    band[news2 >= 7] = 2
    return band.where(news2.notna())


# ---------------------------------------------------------------- features
def _roll_slope(x: pd.Series, w: int) -> pd.Series:
    """Least-squares slope per hour over a rolling window, tolerant to missing values."""
    t = pd.Series(np.arange(len(x), dtype=float) * SAMPLE_MIN / 60.0, index=x.index)
    tm = t.where(x.notna())
    mp = max(3, w // 3)
    mx = x.rolling(w, min_periods=mp).mean()
    mt = tm.rolling(w, min_periods=mp).mean()
    mxt = (x * tm).rolling(w, min_periods=mp).mean()
    mtt = (tm * tm).rolling(w, min_periods=mp).mean()
    var = mtt - mt * mt
    return ((mxt - mx * mt) / var).where(var > 1e-9)


def feature_frame(grid: pd.DataFrame) -> pd.DataFrame:
    """Features for EVERY row of a single patient's 5-min grid (row = 'now')."""
    sm, discarded = clean(grid)
    f = pd.DataFrame(index=grid.index)
    for v in VITALS:
        x = sm[v]
        f[f"{v}_last"] = x
        for w, tag in ((WIN_1H, "1h"), (WIN_2H, "2h")):
            r = x.rolling(w, min_periods=max(3, w // 3))
            f[f"{v}_mean_{tag}"] = r.mean()
            f[f"{v}_min_{tag}"] = r.min()
            f[f"{v}_max_{tag}"] = r.max()
            f[f"{v}_std_{tag}"] = r.std()
            f[f"{v}_slope_{tag}"] = _roll_slope(x, w)
        f[f"{v}_missing_2h"] = x.isna().rolling(WIN_2H, min_periods=1).mean()
    # HR change across the 2 h window (mean of last 15 min minus mean of first 15 min)
    hr = sm["hr"]
    f["hr_delta_2h"] = hr.rolling(3, min_periods=2).mean() - hr.shift(WIN_2H - 3).rolling(3, min_periods=2).mean()
    news = news2_partial(sm)
    f = pd.concat([f, news[["s_rr", "s_spo2", "s_temp", "s_hr", "news2"]]], axis=1)
    f["news2_red"] = news["news2_red"].astype(float)
    f.attrs["smoothed"] = sm
    f.attrs["discarded"] = discarded
    return f


FEATURES: list[str] | None = None  # filled from the saved model metadata at runtime


def to_grid(readings: list[dict]) -> pd.DataFrame:
    """Readings [{time, hr, rr, spo2, temp}] -> regular 5-min grid (missing = NaN, never 0)."""
    df = pd.DataFrame(readings)
    df["time"] = pd.to_datetime(df["time"], utc=True)
    df = df.sort_values("time").set_index("time")
    for v in VITALS:
        if v not in df:
            df[v] = np.nan
        df[v] = pd.to_numeric(df[v], errors="coerce")
    df = df[VITALS].resample(f"{SAMPLE_MIN}min").mean()
    return df
