import json
import sys
from pathlib import Path

ROOT = Path(__file__).parents[1] / "user_data"
sys.path.insert(0, str(ROOT / "strategies"))
import risk


def test_futures_demo_config_stays_within_strategy_limits():
    config = json.loads((ROOT / "config.json").read_text())
    assert config["exchange"]["name"] == "bybit"
    assert config["exchange"]["demo_trading"] is True
    assert config["dry_run"] is False
    assert config["trading_mode"] == "futures"
    assert config["margin_mode"] == "isolated"
    assert config["max_open_trades"] <= risk.MAX_OPEN
    assert config["stake_amount"] <= risk.MAX_STAKE
    assert risk.MAX_LEVERAGE <= 1.0


def test_spot_config_is_not_marked_as_demo_ready():
    # The Spot file is an incomplete template, not an approved runtime config.
    config = json.loads((ROOT / "spot.json").read_text())
    assert config.get("exchange", {}).get("demo_trading") is not True
