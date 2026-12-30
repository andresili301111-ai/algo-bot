from __future__ import annotations

import logging
from datetime import timezone

import talib.abstract as ta

from freqtrade.exceptions import OperationalException
from freqtrade.persistence import Trade
from freqtrade.strategy import IStrategy, stoploss_from_absolute

import risk
import signals

logger = logging.getLogger(__name__)


class TrendStrategy(IStrategy):
    INTERFACE_VERSION = 3
    timeframe = "15m"
    startup_candle_count = 250
    process_only_new_candles = True
    can_short = True

    # Freqtrade expresses futures stoploss as a loss fraction of collateral.
    # 0.30 collateral risk corresponds to a 0.30% underlying move at 100x.
    stoploss = -risk.MAX_STOP_PRICE_DISTANCE * risk.MAX_LEVERAGE
    minimal_roi = {}
    use_exit_signal = True
    use_custom_stoploss = True
    trailing_stop = False
    position_adjustment_enable = False
    max_entry_position_adjustment = 0

    order_types = {
        "entry": "limit",
        "exit": "limit",
        "stoploss": "market",
        "emergency_exit": "market",
        "force_exit": "market",
        "stoploss_on_exchange": True,
    }

    def __init__(self, config):
        super().__init__(config)
        exchange = config.get("exchange", {})
        if (
            config.get("dry_run") is not False
            or exchange.get("demo_trading") is not True
            or config.get("trading_mode") != "futures"
            or config.get("margin_mode") != "isolated"
        ):
            raise OperationalException(
                "TrendStrategy разрешена только на Bybit Futures isolated Demo "
                "(dry_run=false, exchange.demo_trading=true)."
            )
        if exchange.get("name") != "bybit":
            raise OperationalException("Эта стратегия настроена только для Bybit.")
        self._last_entry_estimates = {}

    @property
    def protections(self):
        return [
            {"method": "CooldownPeriod", "stop_duration_candles": 2},
            {
                "method": "StoplossGuard",
                "lookback_period_candles": 96,
                "trade_limit": 3,
                "stop_duration_candles": 48,
                "only_per_pair": False,
            },
        ]

    def populate_indicators(self, df, metadata):
        df["ema20"] = ta.EMA(df, timeperiod=20)
        df["ema50"] = ta.EMA(df, timeperiod=50)
        df["ema200"] = ta.EMA(df, timeperiod=200)
        df["rsi"] = ta.RSI(df, timeperiod=14)
        df["adx"] = ta.ADX(df, timeperiod=14)
        df["atr"] = ta.ATR(df, timeperiod=14)
        df["roc3"] = ta.ROC(df, timeperiod=3) / 100.0
        df["atr_pct"] = df["atr"] / df["close"].replace(0, float("nan"))
        volume_mean = df["volume"].rolling(20, min_periods=20).mean()
        df["volume_ratio"] = df["volume"] / volume_mean.replace(0, float("nan"))
        df["prior_high"] = df["high"].rolling(20, min_periods=20).max().shift(1)
        df["prior_low"] = df["low"].rolling(20, min_periods=20).min().shift(1)
        candle_range = (df["high"] - df["low"]).replace(0, float("nan"))
        df["close_location"] = (df["close"] - df["low"]) / candle_range
        df["body_ratio"] = (df["close"] - df["open"]).abs() / candle_range
        df["trend_score"] = (
            (df["ema20"] - df["ema50"]) / df["atr"].replace(0, float("nan"))
            + (df["ema50"] - df["ema200"]) / df["atr"].replace(0, float("nan"))
        )
        df["momentum_score"] = df["roc3"] * 100.0 + (df["rsi"] - 50.0) / 50.0
        return df

    def populate_entry_trend(self, df, metadata):
        long, short = signals.entries(df)
        df.loc[long, "enter_long"] = 1
        df.loc[short, "enter_short"] = 1
        df.loc[long, "enter_tag"] = "trend_momentum_breakout"
        df.loc[short, "enter_tag"] = "trend_momentum_breakout"
        return df

    def populate_exit_trend(self, df, metadata):
        exit_long, exit_short = signals.exits(df)
        df.loc[exit_long, "exit_long"] = 1
        df.loc[exit_short, "exit_short"] = 1
        return df

    def leverage(
        self, pair, current_time, current_rate, proposed_leverage,
        max_leverage, entry_tag, side, **kwargs
    ):
        # Never let Freqtrade silently clamp the requested leverage to a lower value.
        if not risk.finite(max_leverage) or max_leverage < risk.MAX_LEVERAGE:
            logger.warning(
                "ENTRY BLOCKED %s: Bybit maximum leverage %.4s is below required 100x",
                pair, str(max_leverage),
            )
            raise OperationalException(f"{pair}: 100x leverage is unavailable.")
        return risk.MAX_LEVERAGE

    def _latest_atr(self, pair):
        dataframe, _ = self.dp.get_analyzed_dataframe(pair, self.timeframe)
        if dataframe is None or dataframe.empty:
            return None
        value = dataframe.iloc[-1].get("atr")
        return float(value) if risk.finite(value) and value > 0 else None

    def _daily_pnl(self, current_time):
        day = current_time.astimezone(timezone.utc).replace(
            hour=0, minute=0, second=0, microsecond=0
        )
        closed = Trade.get_trades_proxy(is_open=False, close_date=day)
        day_pnl = sum(float(t.close_profit_abs or 0.0) for t in closed)
        for trade in Trade.get_trades_proxy(is_open=True):
            ticker = self.dp.ticker(trade.pair)
            current_rate = ticker.get("last") if ticker else None
            if not risk.finite(current_rate) or current_rate <= 0:
                return None
            day_pnl += float(trade.stake_amount) * float(
                trade.calc_profit_ratio(float(current_rate))
            )
        return day_pnl if risk.finite(day_pnl) else None

    def _book_is_liquid(self, pair, notional):
        book = self.dp.orderbook(pair, 5)
        bids = book.get("bids") or []
        asks = book.get("asks") or []
        if not bids or not asks:
            return False
        bid = float(bids[0][0])
        ask = float(asks[0][0])
        if min(bid, ask) <= 0 or ask < bid:
            return False
        mid = (bid + ask) / 2.0
        spread = (ask - bid) / mid
        bid_depth = sum(float(price) * float(amount) for price, amount in bids)
        ask_depth = sum(float(price) * float(amount) for price, amount in asks)
        return (
            spread <= risk.MAX_SPREAD_PCT
            and bid_depth >= notional * risk.MIN_BOOK_DEPTH_MULTIPLE
            and ask_depth >= notional * risk.MIN_BOOK_DEPTH_MULTIPLE
        )

    def custom_stake_amount(
        self, pair, current_time, current_rate, proposed_stake, min_stake,
        max_stake, leverage, entry_tag, side, **kwargs
    ):
        # Returning 0 is an explicit no-trade decision; never fall back to a default stake.
        if not risk.finite(leverage) or abs(float(leverage) - risk.MAX_LEVERAGE) > 1e-9:
            return 0.0
        atr = self._latest_atr(pair)
        if atr is None or not risk.finite(current_rate) or current_rate <= 0:
            return 0.0
        stop_distance_pct = min(
            (atr * risk.ATR_STOP_MULTIPLIER) / float(current_rate),
            risk.MAX_STOP_PRICE_DISTANCE,
        )
        if stop_distance_pct < risk.MIN_STOP_PRICE_DISTANCE:
            return 0.0

        equity = self.wallets.get_total_stake_amount()
        open_trades = Trade.get_trades_proxy(is_open=True)
        allocated_margin = sum(float(t.stake_amount) for t in open_trades)
        remaining_margin = risk.margin_budget(equity, allocated_margin)
        available_margin = min(float(max_stake), remaining_margin)
        return risk.stake_for_risk(
            equity=equity,
            stop_distance_pct=stop_distance_pct,
            leverage=float(leverage),
            min_stake=min_stake,
            available_margin=available_margin,
        )

    def confirm_trade_entry(
        self, pair, order_type, amount, rate, time_in_force,
        current_time, entry_tag, side, **kwargs
    ):
        try:
            if side not in ("long", "short") or not risk.finite(amount) or amount <= 0:
                return False
            if not risk.finite(rate) or rate <= 0:
                return False

            # One position per pair. Freqtrade owns order state and retry/reconciliation.
            if any(t.pair == pair for t in Trade.get_trades_proxy(is_open=True)):
                return False

            equity = self.wallets.get_total_stake_amount()
            day_pnl = self._daily_pnl(current_time)
            open_count = Trade.get_open_trade_count()
            if day_pnl is None or not risk.entry_allowed(equity, day_pnl, open_count):
                return False

            atr = self._latest_atr(pair)
            if atr is None:
                return False
            stop = risk.stop_price(float(rate), atr, side)
            if stop is None:
                return False

            safe_stop = risk.liquidation_safe_stop_price(
                float(rate), side, risk.MAX_LEVERAGE
            )
            if safe_stop is None:
                return False
            if (side == "long" and stop <= safe_stop) or (
                side == "short" and stop >= safe_stop
            ):
                logger.warning("ENTRY BLOCKED %s: ATR stop breaches liquidation buffer", pair)
                return False

            notional = float(amount) * float(rate)
            stake = notional / risk.MAX_LEVERAGE
            estimated = risk.estimate_pnl(
                stake, risk.MAX_LEVERAGE, float(rate), float(stop), side
            )
            if estimated is None or estimated["net_pnl"] >= 0:
                return False
            if abs(estimated["net_pnl"]) > equity * risk.RISK_PER_TRADE * 1.05:
                logger.warning(
                    "ENTRY BLOCKED %s: estimated stop loss %.6f exceeds risk budget %.6f",
                    pair, abs(estimated["net_pnl"]), equity * risk.RISK_PER_TRADE,
                )
                return False

            # In live/Demo mode, missing order-book data blocks the order.
            runmode = getattr(self.config.get("runmode"), "value", "")
            if runmode in ("live", "dry_run") and not self._book_is_liquid(pair, notional):
                logger.warning("ENTRY BLOCKED %s: spread/depth check failed", pair)
                return False

            logger.info(
                "ENTRY ESTIMATE %s %s 100x: notional=%.4f, margin=%.4f, "
                "stop=%.8f, estimated_net_loss=%.6f, entry_cost=%.6f, "
                "exit_cost=%.6f, funding_reserve=%.6f",
                pair, side, notional, stake, stop, estimated["net_pnl"],
                estimated["entry_cost"], estimated["exit_cost"],
                estimated["funding_reserve"],
            )
            return True
        except Exception:
            logger.exception("ENTRY BLOCKED %s: validation/API data unavailable", pair)
            return False

    def custom_stoploss(
        self, pair, trade, current_time, current_rate, current_profit,
        after_fill=False, **kwargs
    ):
        try:
            atr = self._latest_atr(pair)
            if atr is None or trade.leverage != risk.MAX_LEVERAGE:
                return None
            stop = risk.stop_price(
                float(current_rate), atr, "short" if trade.is_short else "long"
            )
            if stop is None:
                return None
            return stoploss_from_absolute(
                stop,
                current_rate=float(current_rate),
                is_short=trade.is_short,
                leverage=float(trade.leverage),
            )
        except Exception:
            logger.exception("Could not update ATR stop for %s; keep exchange stop", pair)
            return None

    def custom_exit(
        self, pair, trade, current_time, current_rate, current_profit, **kwargs
    ):
        try:
            if trade.leverage != risk.MAX_LEVERAGE:
                logger.error("%s has unexpected leverage; requesting emergency exit", pair)
                return "leverage_mismatch_emergency_exit"
            elapsed_hours = max(
                0.0, (current_time - trade.open_date_utc).total_seconds() / 3600.0
            )
            funding_periods = max(1.0, elapsed_hours / 8.0)
            estimated = risk.estimate_pnl(
                stake=float(trade.stake_amount),
                leverage=float(trade.leverage),
                entry_price=float(trade.open_rate),
                exit_price=float(current_rate),
                side="short" if trade.is_short else "long",
                funding_periods=funding_periods,
            )
            if estimated is None:
                return None
            equity = self.wallets.get_total_stake_amount()
            target = equity * risk.TARGET_NET_PROFIT_EQUITY
            if estimated["net_pnl"] >= target:
                logger.info(
                    "EXIT ESTIMATE %s: gross=%.6f, costs=%.6f, net=%.6f, target=%.6f",
                    pair, estimated["gross_pnl"], estimated["total_costs"],
                    estimated["net_pnl"], target,
                )
                return "net_take_profit_after_costs"
            if estimated["net_pnl"] <= -(equity * risk.RISK_PER_TRADE):
                return "risk_budget_emergency_exit"
        except Exception:
            logger.exception("Exit PnL estimate unavailable for %s; exchange stop remains active", pair)
        return None

    def confirm_trade_exit(
        self, pair, trade, order_type, amount, rate, time_in_force,
        exit_reason, current_time, **kwargs
    ):
        try:
            estimated = risk.estimate_pnl(
                stake=float(trade.stake_amount),
                leverage=float(trade.leverage),
                entry_price=float(trade.open_rate),
                exit_price=float(rate),
                side="short" if trade.is_short else "long",
                funding_periods=max(
                    1.0, (current_time - trade.open_date_utc).total_seconds() / 28800.0
                ),
            )
            if estimated:
                logger.info(
                    "EXIT CHECK %s reason=%s gross=%.6f costs=%.6f estimated_net=%.6f",
                    pair, exit_reason, estimated["gross_pnl"],
                    estimated["total_costs"], estimated["net_pnl"],
                )
        except Exception:
            logger.exception("Could not estimate exit costs for %s; allowing managed exit", pair)
        # Never block exchange stoploss, emergency exit, force exit, or Freqtrade-managed exits.
        return True
