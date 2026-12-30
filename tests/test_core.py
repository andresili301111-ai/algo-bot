import json, sys
from pathlib import Path
import math
import pandas as pd

ROOT = Path(__file__).parents[1] / "user_data"
sys.path.insert(0, str(ROOT / "strategies"))
import risk, signals


def test_stake_capped():
    assert risk.stake(1_000_000, 10) == risk.MAX_STAKE
    assert risk.stake(400, 10) == 100
    assert risk.stake(100, 60) == 0


def test_limits_block_entry():
    assert risk.entry_allowed(1000, 0, 0)
    assert risk.entry_allowed(1000, -19.99, 0)
    assert not risk.entry_allowed(1000, -20, 0)
    assert not risk.entry_allowed(1000, 0, risk.MAX_OPEN)
    assert not risk.entry_allowed(0, 0, 0)


def test_risk_rejects_non_finite_or_non_numeric_values():
    for invalid in (math.nan, math.inf, -math.inf, True, "1000", None, 10**1000):
        assert not risk.entry_allowed(invalid, 0, 0)
        assert not risk.entry_allowed(1000, invalid, 0)
        assert risk.stake(invalid, 1) == 0


def test_risk_rejects_invalid_open_trade_count():
    for invalid in (-1, True, 1.5, "0", None):
        assert not risk.entry_allowed(1000, 0, invalid)


def test_stake_rejects_invalid_minimum_order_size():
    for invalid in (math.nan, math.inf, -1, True, "10"):
        assert risk.stake(1000, invalid) == 0


def frame(rsi, fast, slow):
    return pd.DataFrame({"rsi": rsi, "ema50": fast, "ema200": slow,
                         "adx": 30, "atr": 1.0, "close": 100.0, "volume": 1.0})


def test_long_and_short():
    long, short = signals.entries(frame([45, 55], 2, 1))
    assert long.tolist() == [False, True] and not short.any()
    long, short = signals.entries(frame([55, 45], 1, 2))
    assert short.tolist() == [False, True] and not long.any()


def test_no_lookahead():
    df = frame([45, 55, 40, 60], 2, 1)
    assert signals.entries(df)[0][:2].tolist() == signals.entries(df[:2])[0].tolist()


def test_configs_demo_only():
    cfg = json.loads((ROOT / "config.json").read_text())
    assert cfg["exchange"]["demo_trading"] is True and cfg["dry_run"] is False
