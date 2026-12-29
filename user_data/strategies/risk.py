"""Лимиты риска для Demo-стратегии."""
STOP = 0.02
RISK_PER_TRADE = 0.005
MAX_STAKE = 200.0
MAX_OPEN = 2
DAILY_LOSS = 0.02
MAX_LEVERAGE = 1.0


def stake(equity: float, min_stake: float | None) -> float:
    if equity <= 0:
        return 0.0
    value = min(equity * RISK_PER_TRADE / STOP, MAX_STAKE)
    return value if value >= (min_stake or 0) else 0.0


def entry_allowed(equity: float, day_pnl: float, open_count: int) -> bool:
    """Block entries at the daily loss limit, using start-of-day equity as baseline.

    day_pnl must include today's realized PnL and current unrealized PnL.
    """
    if equity <= 0 or open_count >= MAX_OPEN:
        return False
    start_of_day_equity = equity - day_pnl
    if start_of_day_equity <= 0:
        return False
    return day_pnl > -(start_of_day_equity * DAILY_LOSS)
