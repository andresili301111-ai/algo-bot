from datetime import timezone

import talib.abstract as ta
from freqtrade.exceptions import OperationalException
from freqtrade.persistence import Trade
from freqtrade.strategy import IStrategy

import risk
import signals


class TrendStrategy(IStrategy):
    INTERFACE_VERSION = 3
    timeframe = "15m"
    startup_candle_count = 400
    stoploss = -risk.STOP
    minimal_roi = {"0": 0.04}
    use_exit_signal = True

    def __init__(self, config):
        super().__init__(config)
        # Защита: реальные деньги запрещены
        if not config.get("dry_run") and not config["exchange"].get("demo_trading"):
            raise OperationalException("Разрешены только Demo, dry-run и backtest")
        futures = config.get("trading_mode") == "futures"
        self.can_short = futures
        self.order_types = {
            "entry": "limit", "exit": "limit", "stoploss": "market",
            "emergency_exit": "market", "force_exit": "market",
            "stoploss_on_exchange": futures,
        }

    @property
    def protections(self):
        return [
            {"method": "CooldownPeriod", "stop_duration_candles": 2},
            {"method": "StoplossGuard", "lookback_period_candles": 96, "trade_limit": 3,
             "stop_duration_candles": 48, "only_per_pair": False},
        ]

    def populate_indicators(self, df, metadata):
        df["ema50"] = ta.EMA(df, timeperiod=50)
        df["ema200"] = ta.EMA(df, timeperiod=200)
        for name, func in (("rsi", ta.RSI), ("adx", ta.ADX), ("atr", ta.ATR)):
            df[name] = func(df, timeperiod=14)
        return df

    def populate_entry_trend(self, df, metadata):
        long, short = signals.entries(df)
        df.loc[long, "enter_long"] = 1
        df.loc[short, "enter_short"] = 1
        return df

    def populate_exit_trend(self, df, metadata):
        exit_long, exit_short = signals.exits(df)
        df.loc[exit_long, "exit_long"] = 1
        df.loc[exit_short, "exit_short"] = 1
        return df

    def custom_stake_amount(self, pair, current_time, current_rate, proposed_stake,
                            min_stake, max_stake, leverage, entry_tag, side, **kwargs):
        return min(risk.stake(self.wallets.get_total_stake_amount(), min_stake), max_stake)

    def confirm_trade_entry(self, pair, order_type, amount, rate, time_in_force,
                            current_time, entry_tag, side, **kwargs):
        day = current_time.astimezone(timezone.utc).replace(
            hour=0, minute=0, second=0, microsecond=0)
        closed = Trade.get_trades_proxy(is_open=False, close_date=day)
        day_pnl = sum(t.close_profit_abs or 0 for t in closed)

        # Include open-position PnL. If a live quote is unavailable, fail closed.
        for trade in Trade.get_trades_proxy(is_open=True):
            try:
                ticker = self.dp.ticker(trade.pair)
                current_rate = ticker.get("last") if ticker else None
                if not current_rate:
                    return False
                day_pnl += trade.stake_amount * trade.calc_profit_ratio(current_rate)
            except Exception:
                return False

        return risk.entry_allowed(self.wallets.get_total_stake_amount(), day_pnl,
                                  Trade.get_open_trade_count())

    def leverage(self, pair, current_time, current_rate, proposed_leverage,
                 max_leverage, entry_tag, side, **kwargs):
        return risk.MAX_LEVERAGE
