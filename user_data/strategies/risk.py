"""Лимиты риска для Demo-стратегии."""

import math

STOP = 0.02
RISK_PER_TRADE = 0.005
MAX_STAKE = 200.0
MAX_OPEN = 2
DAILY_LOSS = 0.02
MAX_LEVERAGE = 1.0


def _finite_number(value: object) -> bool:
    """Accept only finite numeric values; bool is not a valid financial amount."""
    if not isinstance(value, (int, float)) or isinstance(value, bool):
        return False
    try:
        return math.isfinite(value)
    except OverflowError:
        return False


def stake(equity: float, min_stake: float | None) -> float:
    if not _finite_number(equity) or equity <= 0:
        return 0.0
    if min_stake is not None and (
        not _finite_number(min_stake) or min_stake < 0
    ):
        return 0.0
    value = min(equity * RISK_PER_TRADE / STOP, MAX_STAKE)
    return value if value >= (min_stake or 0) else 0.0


def entry_allowed(equity: float, day_pnl: float, open_count: int) -> bool:
    """Fail closed on invalid account values or exhausted daily/open-trade limits."""
    if not _finite_number(equity) or equity <= 0:
        return False
    if not _finite_number(day_pnl):
        return False
    if isinstance(open_count, bool) or not isinstance(open_count, int):
        return False
    if open_count < 0 or open_count >= MAX_OPEN:
        return False
    return day_pnl > -(equity * DAILY_LOSS)
