import ast
import json
import sys
from pathlib import Path

ROOT = Path(__file__).parents[1] / "user_data"
sys.path.insert(0, str(ROOT / "strategies"))
import risk


def test_futures_demo_config_is_isolated_and_uses_fixed_100x_policy():
    config = json.loads((ROOT / "config.json").read_text())
    assert config["exchange"]["name"] == "bybit"
    assert config["exchange"]["demo_trading"] is True
    assert config["dry_run"] is False
    assert config["trading_mode"] == "futures"
    assert config["margin_mode"] == "isolated"
    assert config["stake_amount"] == "unlimited"
    assert config["max_open_trades"] == risk.MAX_OPEN
    assert config["liquidation_buffer"] == risk.LIQUIDATION_BUFFER
    assert risk.MAX_LEVERAGE == 100
    assert risk.MAX_MARGIN_FRACTION == 0.50
    assert risk.RISK_PER_TRADE == 0.005
    assert risk.DAILY_LOSS == 0.02


def test_spot_config_is_not_marked_as_demo_ready():
    # The Spot file is an incomplete template, not an approved runtime config.
    config = json.loads((ROOT / "spot.json").read_text())
    assert config.get("exchange", {}).get("demo_trading") is not True


def test_demo_config_never_uses_live_or_cross_margin():
    config = json.loads((ROOT / "config.json").read_text())
    assert config["dry_run"] is False
    assert config["exchange"]["demo_trading"] is True
    assert config["margin_mode"] == "isolated"


def test_strategy_source_is_valid_python():
    source = (ROOT / "strategies" / "TrendStrategy.py").read_text()
    ast.parse(source)
