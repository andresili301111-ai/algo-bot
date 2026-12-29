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
    """Block entries when today's realized + unrealized PnL reaches 2% of current equity."""
    if equity <= 0 or open_count >= MAX_OPEN:
        return False
    return day_pnl > -(equity * DAILY_LOSS)
