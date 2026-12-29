"""Правила входа и выхода на готовых индикаторах."""


def entries(df):
    active = (df["adx"] > 20) & (df["volume"] > 0) & (df["atr"] / df["close"] < 0.015)
    cross_up = (df["rsi"] > 50) & (df["rsi"].shift(1) <= 50)
    cross_down = (df["rsi"] < 50) & (df["rsi"].shift(1) >= 50)
    long = active & (df["ema50"] > df["ema200"]) & cross_up
    short = active & (df["ema50"] < df["ema200"]) & cross_down
    return long, short


def exits(df):
    return df["ema50"] < df["ema200"], df["ema50"] > df["ema200"]
