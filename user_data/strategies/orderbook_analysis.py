"""Order-book and aggressive-trade confirmation helpers.

These functions are deliberately fail-closed: incomplete or malformed market data
must never confirm a directional entry.
"""
from __future__ import annotations

import math
from statistics import median


def _number(value):
    try:
        result = float(value)
    except (TypeError, ValueError, OverflowError):
        return None
    return result if math.isfinite(result) and result > 0 else None


def aggressive_buy_ratio(trades):
    """Return aggressive buy quote-volume / total quote-volume for one candle."""
    if not isinstance(trades, (list, tuple)) or not trades:
        return float("nan")
    buy = 0.0
    sell = 0.0
    for trade in trades:
        if not isinstance(trade, dict):
            continue
        side = str(trade.get("side", "")).lower()
        price = _number(trade.get("price"))
        amount = _number(trade.get("amount"))
        cost = _number(trade.get("cost"))
        notional = cost if cost is not None else (
            price * amount if price is not None and amount is not None else None
        )
        if notional is None:
            continue
        if side == "buy":
            buy += notional
        elif side == "sell":
            sell += notional
    total = buy + sell
    return buy / total if total > 0 else float("nan")


def analyze_orderbook(book, previous=None, levels=10):
    """Normalize a CCXT/Freqtrade order book and derive OBI, microprice and OFI."""
    if not isinstance(book, dict):
        return None
    bids = book.get("bids") or []
    asks = book.get("asks") or []
    if len(bids) < 5 or len(asks) < 5:
        return None

    def parse(side):
        result = []
        for level in side[:levels]:
            if not isinstance(level, (list, tuple)) or len(level) < 2:
                return None
            price = _number(level[0])
            amount = _number(level[1])
            if price is None or amount is None:
                return None
            result.append((price, amount, price * amount))
        return result

    bid_levels = parse(bids)
    ask_levels = parse(asks)
    if not bid_levels or not ask_levels:
        return None
    best_bid, best_bid_qty, _ = bid_levels[0]
    best_ask, best_ask_qty, _ = ask_levels[0]
    if best_ask <= best_bid:
        return None

    mid = (best_bid + best_ask) / 2.0
    spread_pct = (best_ask - best_bid) / mid
    bid_depth = sum(level[2] for level in bid_levels)
    ask_depth = sum(level[2] for level in ask_levels)
    total_depth = bid_depth + ask_depth
    if total_depth <= 0 or best_bid_qty + best_ask_qty <= 0:
        return None

    imbalance = (bid_depth - ask_depth) / total_depth
    microprice = (
        best_ask * best_bid_qty + best_bid * best_ask_qty
    ) / (best_bid_qty + best_ask_qty)
    microprice_offset = (microprice - mid) / mid

    ofi_ratio = 0.0
    if previous:
        old_bid = previous.get("best_bid")
        old_ask = previous.get("best_ask")
        old_bid_qty = previous.get("best_bid_qty")
        old_ask_qty = previous.get("best_ask_qty")
        if all(_number(v) is not None for v in (old_bid, old_ask, old_bid_qty, old_ask_qty)):
            if best_bid > old_bid:
                bid_flow = best_bid_qty
            elif best_bid == old_bid:
                bid_flow = best_bid_qty - old_bid_qty
            else:
                bid_flow = -old_bid_qty

            if best_ask < old_ask:
                ask_flow = -best_ask_qty
            elif best_ask == old_ask:
                ask_flow = -(best_ask_qty - old_ask_qty)
            else:
                ask_flow = old_ask_qty
            scale = best_bid_qty + best_ask_qty + old_bid_qty + old_ask_qty
            if scale > 0:
                ofi_ratio = (bid_flow + ask_flow) / scale

    def near_mid_walls(side_levels):
        notionals = [level[2] for level in side_levels]
        typical = median(notionals)
        if typical <= 0:
            return []
        return [
            price for price, _amount, notional in side_levels
            if notional >= typical * 4.0 and abs(price - mid) / mid <= 0.0015
        ]

    return {
        "best_bid": best_bid,
        "best_ask": best_ask,
        "best_bid_qty": best_bid_qty,
        "best_ask_qty": best_ask_qty,
        "spread_pct": spread_pct,
        "bid_depth": bid_depth,
        "ask_depth": ask_depth,
        "imbalance": imbalance,
        "microprice_offset": microprice_offset,
        "ofi_ratio": ofi_ratio,
        "bid_walls": near_mid_walls(bid_levels),
        "ask_walls": near_mid_walls(ask_levels),
    }


def _persistent_wall(samples, side):
    key = "ask_walls" if side == "long" else "bid_walls"
    wall_prices = [price for sample in samples for price in sample.get(key, [])]
    for price in wall_prices:
        matches = sum(
            any(abs(other - price) / price <= 0.0005 for other in sample.get(key, []))
            for sample in samples
        )
        if matches >= 2:
            return True
    return False


def direction_confirms(samples, side, current_time):
    """Require three fresh, agreeing book snapshots; opposing persistent walls veto."""
    if side not in ("long", "short") or len(samples) < 3:
        return False
    recent = samples[-3:]
    if any(not isinstance(sample, dict) for sample in recent):
        return False
    for sample in recent:
        timestamp = sample.get("timestamp")
        if timestamp is None:
            return False
        age = (current_time - timestamp).total_seconds()
        if age < 0 or age > 25:
            return False

    if _persistent_wall(recent, side):
        return False

    imbalance = sum(s["imbalance"] for s in recent) / 3.0
    microprice = sum(s["microprice_offset"] for s in recent) / 3.0
    ofi = sum(s["ofi_ratio"] for s in recent) / 3.0
    if side == "long":
        return imbalance >= 0.15 and microprice > 0 and ofi > 0.01
    return imbalance <= -0.15 and microprice < 0 and ofi < -0.01
