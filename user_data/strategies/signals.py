"""Vectorized trend, momentum and breakout confirmation rules (no ML)."""


def entries(df):
    """Require aligned trend, directional momentum and a volume-confirmed breakout."""
    valid = (
        (df["adx"] >= 22)
        & (df["volume"] > 0)
        & (df["volume_ratio"] >= 1.2)
        & (df["atr_pct"] >= 0.0005)
        & (df["atr_pct"] <= 0.008)
        & (df["body_ratio"] >= 0.30)
    )

    # A breakout must close beyond the prior 20-candle range, not merely wick through it.
    long_breakout = (
        (df["close"] > df["prior_high"] + 0.10 * df["atr"])
        & (df["close_location"] >= 0.70)
        & ((df["close"] - df["prior_high"]) <= 1.5 * df["atr"])
    )
    short_breakout = (
        (df["close"] < df["prior_low"] - 0.10 * df["atr"])
        & (df["close_location"] <= 0.30)
        & ((df["prior_low"] - df["close"]) <= 1.5 * df["atr"])
    )

    trend_long = (df["ema20"] > df["ema50"]) & (df["ema50"] > df["ema200"])
    trend_short = (df["ema20"] < df["ema50"]) & (df["ema50"] < df["ema200"])
    trend_1h_long = (df["ema20_1h"] > df["ema50_1h"]) & (df["ema50_1h"] > df["ema200_1h"])
    trend_4h_long = (df["ema20_4h"] > df["ema50_4h"]) & (df["ema50_4h"] > df["ema200_4h"])
    trend_1h_short = (df["ema20_1h"] < df["ema50_1h"]) & (df["ema50_1h"] < df["ema200_1h"])
    trend_4h_short = (df["ema20_4h"] < df["ema50_4h"]) & (df["ema50_4h"] < df["ema200_4h"])
    momentum_long = (df["roc3"] > 0.001) & df["rsi"].between(52, 72)
    momentum_short = (df["roc3"] < -0.001) & df["rsi"].between(28, 48)

    # Public trade prints are classified by aggressor side: buy pressure must
    # support longs and sell pressure must support shorts. Missing data fails closed.
    tradeflow_long = df["aggressive_buy_ratio"] >= 0.55
    tradeflow_short = df["aggressive_buy_ratio"] <= 0.45

    return valid & trend_long & trend_1h_long & trend_4h_long & momentum_long & long_breakout & tradeflow_long, (
        valid & trend_short & trend_1h_short & trend_4h_short & momentum_short & short_breakout & tradeflow_short
    )


def exits(df):
    """Exit when short-term trend structure reverses."""
    return (
        (df["ema20"] < df["ema50"]) | (df["rsi"] < 45),
        (df["ema20"] > df["ema50"]) | (df["rsi"] > 55),
    )
