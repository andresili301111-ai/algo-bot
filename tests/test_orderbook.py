from datetime import datetime, timedelta, timezone
import math
import sys
from pathlib import Path

ROOT = Path(__file__).parents[1] / "user_data" / "strategies"
sys.path.insert(0, str(ROOT))
import orderbook_analysis as ob


def book(long_bias=True, bid_size=10, ask_size=3, ask_wall=False):
    bids = [
        [100.0, bid_size], [99.9, 8], [99.8, 8], [99.7, 8], [99.6, 8],
        [99.5, 8], [99.4, 8], [99.3, 8], [99.2, 8], [99.1, 8],
    ]
    asks = [
        [100.1, 30 if ask_wall else ask_size], [100.2, 3], [100.3, 3],
        [100.4, 3], [100.5, 3], [100.6, 3], [100.7, 3],
        [100.8, 3], [100.9, 3], [101.0, 3],
    ]
    if not long_bias:
        bids = [
            [100.0, bid_size], [99.9, 3], [99.8, 3], [99.7, 3], [99.6, 3],
            [99.5, 3], [99.4, 3], [99.3, 3], [99.2, 3], [99.1, 3],
        ]
        asks = [
            [100.1, ask_size], [100.2, 8], [100.3, 8], [100.4, 8],
            [100.5, 8], [100.6, 8], [100.7, 8], [100.8, 8],
            [100.9, 8], [101.0, 8],
        ]
    if ask_wall:
        # Put the persistent wall one level away from the best ask so the
        # microprice itself remains bullish; the veto is tested independently.
        asks[1][1] = 30
    return {"bids": bids, "asks": asks}


def test_orderbook_metrics_and_long_confirmation():
    now = datetime.now(timezone.utc)
    samples = []
    previous = None
    for index, (bid_qty, ask_qty) in enumerate(((10, 5), (12, 4), (14, 3))):
        current = ob.analyze_orderbook(book(bid_size=bid_qty, ask_size=ask_qty), previous)
        assert current is not None
        current["timestamp"] = now - timedelta(seconds=20 - index * 10)
        samples.append(current)
        previous = current
    assert samples[-1]["imbalance"] > 0.15
    assert samples[-1]["microprice_offset"] > 0
    assert samples[-1]["ofi_ratio"] > 0
    assert ob.direction_confirms(samples, "long", now)


def test_orderbook_short_confirmation():
    now = datetime.now(timezone.utc)
    samples = []
    previous = None
    for index, (bid_qty, ask_qty) in enumerate(((5, 10), (4, 12), (3, 14))):
        current = ob.analyze_orderbook(book(long_bias=False, bid_size=bid_qty, ask_size=ask_qty), previous)
        assert current is not None
        current["timestamp"] = now - timedelta(seconds=20 - index * 10)
        samples.append(current)
        previous = current
    assert samples[-1]["imbalance"] < -0.15
    assert samples[-1]["microprice_offset"] < 0
    assert samples[-1]["ofi_ratio"] < 0
    assert ob.direction_confirms(samples, "short", now)


def test_missing_stale_or_invalid_book_samples_fail_closed():
    now = datetime.now(timezone.utc)
    sample = ob.analyze_orderbook(book())
    sample["timestamp"] = now - timedelta(seconds=40)
    assert not ob.direction_confirms([sample, sample, sample], "long", now)
    assert not ob.direction_confirms([sample, None, sample], "long", now)
    assert ob.analyze_orderbook({"bids": [], "asks": []}) is None
    assert ob.analyze_orderbook({"bids": [[100, 1]] * 5, "asks": [[100, 1]] * 5}) is None


def test_persistent_opposing_liquidity_wall_vetoes_long():
    now = datetime.now(timezone.utc)
    samples = []
    previous = None
    for index in range(3):
        current = ob.analyze_orderbook(book(bid_size=12 + index, ask_size=3, ask_wall=True), previous)
        assert current is not None
        current["timestamp"] = now - timedelta(seconds=20 - index * 10)
        samples.append(current)
        previous = current
    assert not ob.direction_confirms(samples, "long", now)


def test_aggressive_trade_ratio_uses_quote_volume_and_fails_closed():
    trades = [
        {"side": "buy", "price": 100, "amount": 2},
        {"side": "sell", "price": 100, "amount": 1},
    ]
    assert math.isclose(ob.aggressive_buy_ratio(trades), 2 / 3)
    assert math.isnan(ob.aggressive_buy_ratio([]))
    assert math.isnan(ob.aggressive_buy_ratio([{"side": "unknown", "price": 100, "amount": 1}]))
