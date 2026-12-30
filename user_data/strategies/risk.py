"""Conservative risk and PnL calculations for Bybit Futures Demo.

All amounts are USDT. Stake is isolated collateral before leverage.
The strategy uses Bybit/Freqtrade's fetched leverage tiers for its pre-entry
liquidation estimate. A fallback MMR exists only for isolated unit tests and
must not be used by the live/Demo entry gate.
"""
from __future__ import annotations

import math

MAX_LEVERAGE = 100.0
MAX_MARGIN_FRACTION = 0.50
RISK_PER_TRADE = 0.005       # 0.5% of account equity, including estimated costs
DAILY_LOSS = 0.02            # 2% of account equity
MAX_OPEN = 2

ATR_STOP_MULTIPLIER = 1.5
MAX_STOP_PRICE_DISTANCE = 0.003  # 0.30% underlying price move at 100x
MIN_STOP_PRICE_DISTANCE = 0.0005
LIQUIDATION_BUFFER = 0.20
MAINTENANCE_MARGIN_RATE_FALLBACK = 0.005  # tests only; never used for Demo entries

ESTIMATED_TAKER_FEE = 0.0006
ESTIMATED_SLIPPAGE = 0.0002
FUNDING_RESERVE_PER_8H = 0.0003
TARGET_NET_PROFIT_EQUITY = 0.001
MAX_SPREAD_PCT = 0.0005
MIN_BOOK_DEPTH_MULTIPLE = 3.0


def finite(value: object) -> bool:
    if not isinstance(value, (int, float)) or isinstance(value, bool):
        return False
    try:
        return math.isfinite(value)
    except OverflowError:
        return False


def _positive(value: object) -> bool:
    return finite(value) and float(value) > 0


def entry_allowed(equity: float, day_pnl: float, open_count: int) -> bool:
    """Fail closed on invalid account values or exhausted limits."""
    if not _positive(equity) or not finite(day_pnl):
        return False
    if isinstance(open_count, bool) or not isinstance(open_count, int):
        return False
    if open_count < 0 or open_count >= MAX_OPEN:
        return False
    return day_pnl > -(equity * DAILY_LOSS)


def margin_budget(equity: float, allocated_margin: float) -> float:
    """Remaining collateral budget; 50% is a ceiling across all open positions."""
    if not _positive(equity) or not finite(allocated_margin) or allocated_margin < 0:
        return 0.0
    return max(0.0, equity * MAX_MARGIN_FRACTION - allocated_margin)


def maintenance_margin_rate_for_notional(
    tiers: object, notional: float, required_leverage: float = MAX_LEVERAGE
) -> float | None:
    """Return MMR from the Bybit tier covering notional, or fail closed."""
    if not isinstance(tiers, (list, tuple)) or not _positive(notional):
        return None
    for tier in tiers:
        if not isinstance(tier, dict):
            continue
        minimum = tier.get("minNotional", 0.0)
        maximum = tier.get("maxNotional")
        max_leverage = tier.get("maxLeverage")
        mmr = tier.get("maintenanceMarginRate")
        if not finite(minimum) or not finite(max_leverage) or not finite(mmr):
            continue
        if maximum is not None and not finite(maximum):
            continue
        if float(max_leverage) < required_leverage or float(mmr) < 0:
            continue
        if float(notional) >= float(minimum) and (
            maximum is None or float(notional) <= float(maximum)
        ):
            return float(mmr)
    return None


def estimate_liquidation_price(
    entry_price: float,
    side: str,
    leverage: float,
    maintenance_margin_rate: float = MAINTENANCE_MARGIN_RATE_FALLBACK,
) -> float | None:
    """Approximate isolated liquidation price from initial margin and tier MMR."""
    if (
        not _positive(entry_price)
        or not _positive(leverage)
        or not finite(maintenance_margin_rate)
        or maintenance_margin_rate < 0
        or maintenance_margin_rate >= 1.0 / float(leverage)
        or side not in ("long", "short")
    ):
        return None
    move = 1.0 / float(leverage) - float(maintenance_margin_rate)
    if side == "long":
        return float(entry_price) * (1.0 - move)
    return float(entry_price) * (1.0 + move)


def liquidation_safe_stop_price(
    entry_price: float,
    side: str,
    leverage: float,
    maintenance_margin_rate: float,
    buffer: float = LIQUIDATION_BUFFER,
) -> float | None:
    """Freqtrade-style buffered liquidation boundary; stop must stay inside it."""
    liq = estimate_liquidation_price(entry_price, side, leverage, maintenance_margin_rate)
    if liq is None or not finite(buffer) or not 0 <= buffer < 1:
        return None
    if side == "long":
        return liq + (float(entry_price) - liq) * buffer
    return liq - (liq - float(entry_price)) * buffer


def stop_price(entry_price: float, atr: float, side: str) -> float | None:
    if not _positive(entry_price) or not _positive(atr) or side not in ("long", "short"):
        return None
    distance = min(float(atr) * ATR_STOP_MULTIPLIER,
                   float(entry_price) * MAX_STOP_PRICE_DISTANCE)
    if side == "long":
        return float(entry_price) - distance
    return float(entry_price) + distance


def estimate_pnl(
    stake: float,
    leverage: float,
    entry_price: float,
    exit_price: float,
    side: str,
    fee_rate: float = ESTIMATED_TAKER_FEE,
    slippage_rate: float = ESTIMATED_SLIPPAGE,
    funding_rate_per_8h: float = FUNDING_RESERVE_PER_8H,
    funding_periods: float = 1.0,
) -> dict[str, float] | None:
    """Estimate gross/net PnL and entry/exit costs, conservatively charging funding."""
    values = (stake, leverage, entry_price, exit_price, fee_rate, slippage_rate,
              funding_rate_per_8h, funding_periods)
    if not all(finite(v) for v in values):
        return None
    if min(stake, leverage, entry_price, exit_price) <= 0:
        return None
    if min(fee_rate, slippage_rate, funding_rate_per_8h, funding_periods) < 0:
        return None
    direction = 1.0 if side == "long" else -1.0 if side == "short" else 0.0
    if direction == 0:
        return None

    entry_notional = float(stake) * float(leverage)
    exit_notional = entry_notional * float(exit_price) / float(entry_price)
    gross = direction * (float(exit_price) - float(entry_price)) / float(entry_price) * entry_notional
    entry_fee = entry_notional * (float(fee_rate) + float(slippage_rate))
    exit_fee = exit_notional * (float(fee_rate) + float(slippage_rate))
    # Charge the reserve for either side; do not assume a funding receipt.
    funding = entry_notional * float(funding_rate_per_8h) * float(funding_periods)
    total_costs = entry_fee + exit_fee + funding
    return {
        "notional": entry_notional,
        "gross_pnl": gross,
        "entry_cost": entry_fee,
        "exit_cost": exit_fee,
        "funding_reserve": funding,
        "total_costs": total_costs,
        "net_pnl": gross - total_costs,
    }


def stake_for_risk(
    equity: float,
    stop_distance_pct: float,
    leverage: float,
    min_stake: float | None,
    available_margin: float,
    fee_rate: float = ESTIMATED_TAKER_FEE,
    slippage_rate: float = ESTIMATED_SLIPPAGE,
    funding_reserve: float = FUNDING_RESERVE_PER_8H,
) -> float:
    """Size isolated collateral so stop + fees + slippage + funding fit account risk."""
    values = (equity, stop_distance_pct, leverage, available_margin,
              fee_rate, slippage_rate, funding_reserve)
    if not all(finite(v) for v in values):
        return 0.0
    if min(equity, stop_distance_pct, leverage) <= 0 or available_margin <= 0:
        return 0.0
    if min(fee_rate, slippage_rate, funding_reserve) < 0:
        return 0.0
    if min_stake is not None and (not finite(min_stake) or min_stake < 0):
        return 0.0

    loss_fraction_of_margin = leverage * (
        stop_distance_pct + 2.0 * (fee_rate + slippage_rate) + funding_reserve
    )
    if loss_fraction_of_margin <= 0 or not finite(loss_fraction_of_margin):
        return 0.0
    risk_amount = equity * RISK_PER_TRADE
    risk_limited_stake = risk_amount / loss_fraction_of_margin
    stake = min(risk_limited_stake, available_margin)
    if min_stake is not None and stake < min_stake:
        return 0.0
    return max(0.0, stake)


def net_profit_target_price(
    entry_price: float,
    side: str,
    stake: float,
    leverage: float,
    target_net_pnl: float,
    fee_rate: float = ESTIMATED_TAKER_FEE,
    slippage_rate: float = ESTIMATED_SLIPPAGE,
    funding_reserve: float = FUNDING_RESERVE_PER_8H,
) -> float | None:
    """Approximate price needed to cover round-trip costs and a net USDT target."""
    values = (entry_price, stake, leverage, target_net_pnl, fee_rate,
              slippage_rate, funding_reserve)
    if not all(finite(v) for v in values) or min(entry_price, stake, leverage) <= 0:
        return None
    if min(target_net_pnl, fee_rate, slippage_rate, funding_reserve) < 0:
        return None
    notional = stake * leverage
    cost_rate = 2.0 * (fee_rate + slippage_rate) + funding_reserve
    move = cost_rate + target_net_pnl / notional
    if move >= 0.5:
        return None
    if side == "long":
        return entry_price * (1.0 + move)
    if side == "short":
        return entry_price * (1.0 - move)
    return None
