import json
import math
import sys
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).parents[1] / "user_data"
sys.path.insert(0, str(ROOT / "strategies"))
import risk
import signals


def test_margin_budget_caps_all_open_positions_at_half_equity():
    assert risk.margin_budget(20, 0) == 10
    assert risk.margin_budget(20, 6) == 4
    assert risk.margin_budget(20, 10) == 0
    assert risk.margin_budget(0, 0) == 0


def test_stake_sizing_respects_risk_budget_and_available_margin():
    stake = risk.stake_for_risk(20, 0.003, 100, 0.01, 10)
    assert math.isclose(stake, 20 * risk.RISK_PER_TRADE / 0.49, rel_tol=1e-9)
    assert risk.stake_for_risk(20, 0.003, 100, 0.01, 0.1) == 0.1
    assert risk.stake_for_risk(20, 0.003, 100, 0.3, 10) == 0


def test_risk_rejects_non_finite_or_non_numeric_values():
    for invalid in (math.nan, math.inf, -math.inf, True, "20", None, 10**1000):
        assert risk.margin_budget(invalid, 0) == 0
        assert risk.stake_for_risk(20, 0.003, 100, 0.01, invalid) == 0


def test_entry_limits_fail_closed():
    assert risk.entry_allowed(20, 0, 0)
    assert risk.entry_allowed(20, -0.399, 0)
    assert not risk.entry_allowed(20, -0.4, 0)
    assert not risk.entry_allowed(20, 0, risk.MAX_OPEN)
    assert not risk.entry_allowed(0, 0, 0)
    assert not risk.entry_allowed(20, math.nan, 0)
    assert not risk.entry_allowed(20, 0, True)


def test_bybit_tier_mmr_is_required_and_selected_by_notional():
    tiers = [
        {"minNotional": 0, "maxNotional": 1000, "maxLeverage": 100,
         "maintenanceMarginRate": 0.005},
        {"minNotional": 1000, "maxNotional": 10000, "maxLeverage": 50,
         "maintenanceMarginRate": 0.01},
    ]
    assert risk.maintenance_margin_rate_for_notional(tiers, 500) == 0.005
    assert risk.maintenance_margin_rate_for_notional(tiers, 1500) is None
    assert risk.maintenance_margin_rate_for_notional([], 500) is None


def test_liquidation_buffer_and_atr_stop_are_consistent():
    liquidation = risk.estimate_liquidation_price(100, "long", 100, 0.005)
    safe_stop = risk.liquidation_safe_stop_price(100, "long", 100, 0.005)
    stop = risk.stop_price(100, 0.2, "long")
    assert math.isclose(liquidation, 99.5)
    assert math.isclose(safe_stop, 99.6)
    assert math.isclose(stop, 99.7)
    assert stop > safe_stop


def test_pnl_estimator_includes_both_sides_costs_and_funding():
    result = risk.estimate_pnl(0.204081632653, 100, 100, 99.7, "long")
    assert result is not None
    assert result["gross_pnl"] < 0
    assert result["entry_cost"] > 0
    assert result["exit_cost"] > 0
    assert result["funding_reserve"] > 0
    assert result["net_pnl"] < result["gross_pnl"]


def test_profit_target_price_covers_costs_for_both_sides():
    long_target = risk.net_profit_target_price(100, "long", 1, 100, 0.1)
    short_target = risk.net_profit_target_price(100, "short", 1, 100, 0.1)
    assert long_target > 100
    assert short_target < 100
    assert risk.net_profit_target_price(100, "long", 0, 100, 0.1) is None


def signal_frame(side="long"):
    if side == "long":
        row = {
            "adx": 30, "volume": 10, "volume_ratio": 1.5, "atr_pct": 0.001,
            "body_ratio": 0.6, "close": 102, "prior_high": 101, "prior_low": 99,
            "atr": 1, "close_location": 0.8, "ema20": 102, "ema50": 101,
            "ema200": 100, "roc3": 0.01, "rsi": 60,
            "aggressive_buy_ratio": 0.70,
            "ema20_1h": 102, "ema50_1h": 101, "ema200_1h": 100,
            "ema20_4h": 103, "ema50_4h": 102, "ema200_4h": 101,
        }
    else:
        row = {
            "adx": 30, "volume": 10, "volume_ratio": 1.5, "atr_pct": 0.001,
            "body_ratio": 0.6, "close": 98, "prior_high": 101, "prior_low": 99,
            "atr": 1, "close_location": 0.2, "ema20": 98, "ema50": 99,
            "ema200": 100, "roc3": -0.01, "rsi": 40,
            "aggressive_buy_ratio": 0.30,
            "ema20_1h": 98, "ema50_1h": 99, "ema200_1h": 100,
            "ema20_4h": 97, "ema50_4h": 98, "ema200_4h": 99,
        }
    return pd.DataFrame([row])


def test_trend_momentum_and_confirmed_breakout():
    long, short = signals.entries(signal_frame("long"))
    assert bool(long.iloc[0]) and not bool(short.iloc[0])
    long, short = signals.entries(signal_frame("short"))
    assert bool(short.iloc[0]) and not bool(long.iloc[0])


def test_false_breakout_is_rejected_without_volume_or_close_confirmation():
    df = signal_frame("long")
    df.loc[0, "volume_ratio"] = 0.8
    assert not bool(signals.entries(df)[0].iloc[0])
    df = signal_frame("long")
    df.loc[0, "close_location"] = 0.4
    assert not bool(signals.entries(df)[0].iloc[0])


def test_tradeflow_must_confirm_the_same_direction():
    df = signal_frame("long")
    df.loc[0, "aggressive_buy_ratio"] = 0.40
    long, short = signals.entries(df)
    assert not bool(long.iloc[0]) and not bool(short.iloc[0])

    df = signal_frame("short")
    df.loc[0, "aggressive_buy_ratio"] = 0.60
    long, short = signals.entries(df)
    assert not bool(long.iloc[0]) and not bool(short.iloc[0])


def test_no_lookahead_in_breakout_inputs():
    df = pd.DataFrame([
        {"adx": 30, "volume": 10, "volume_ratio": 1.5, "atr_pct": 0.001,
         "body_ratio": 0.6, "close": 100, "prior_high": 101, "prior_low": 99,
         "atr": 1, "close_location": 0.5, "ema20": 102, "ema50": 101,
         "ema200": 100, "roc3": 0.01, "rsi": 60},
        signal_frame("long").iloc[0].to_dict(),
    ])
    full = signals.entries(df)[0]
    prefix = signals.entries(df.iloc[:1])[0]
    assert full.iloc[0] == prefix.iloc[0] == False


def test_futures_demo_config_is_fixed_to_100x_and_half_margin_cap():
    config = json.loads((ROOT / "config.json").read_text())
    assert config["exchange"]["name"] == "bybit"
    assert config["exchange"]["demo_trading"] is True
    assert config["dry_run"] is False
    assert config["trading_mode"] == "futures"
    assert config["margin_mode"] == "isolated"
    assert config["stake_amount"] == "unlimited"
    assert config["liquidation_buffer"] == risk.LIQUIDATION_BUFFER
    assert risk.MAX_LEVERAGE == 100
    assert risk.MAX_MARGIN_FRACTION == 0.5


def test_higher_timeframe_trend_must_confirm_entry_direction():
    df = signal_frame("long")
    df.loc[0, "ema20_1h"] = 99
    long, short = signals.entries(df)
    assert not bool(long.iloc[0]) and not bool(short.iloc[0])
    df = signal_frame("short")
    df.loc[0, "ema20_4h"] = 101
    long, short = signals.entries(df)
    assert not bool(long.iloc[0]) and not bool(short.iloc[0])
