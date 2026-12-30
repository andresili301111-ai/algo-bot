from __future__ import annotations

import logging
from collections import deque
from datetime import timedelta, timezone

import talib.abstract as ta

from freqtrade.exceptions import OperationalException
from freqtrade.persistence import Trade
from freqtrade.strategy import IStrategy, merge_informative_pair, stoploss_from_absolute

import orderbook_analysis
import risk
import signals

logger = logging.getLogger(__name__)


class TrendStrategy(IStrategy):
    INTERFACE_VERSION = 3
    timeframe = "15m"
    startup_candle_count = 250
    process_only_new_candles = True
    can_short = True

    # Futures stoploss is expressed as risk relative to collateral, not price.
    stoploss = -risk.MAX_STOP_PRICE_DISTANCE * risk.MAX_LEVERAGE
    minimal_roi = {}
    use_exit_signal = True
    use_custom_stoploss = True
    trailing_stop = False
    position_adjustment_enable = False
    max_entry_position_adjustment = 0
    stoploss_on_exchange_interval = 30

    order_types = {
        "entry": "limit",
        "exit": "market",
        "stoploss": "market",
        "emergency_exit": "market",
        "force_exit": "market",
        "stoploss_on_exchange": True,
    }

    def __init__(self, config):
        super().__init__(config)
        exchange = config.get("exchange", {})
        runmode = getattr(config.get("runmode"), "value", "")
        is_backtest = runmode in ("backtest", "hyperopt")
        if config.get("trading_mode") != "futures" or config.get("margin_mode") != "isolated":
            raise OperationalException("TrendStrategy requires isolated Futures.")
        if exchange.get("name") != "bybit":
            raise OperationalException("Эта стратегия настроена только для Bybit.")
        if is_backtest:
            if config.get("dry_run") is not True:
                raise OperationalException("Backtesting must use Freqtrade dry-run mode.")
        elif config.get("dry_run") is not False or exchange.get("demo_trading") is not True:
            raise OperationalException(
                "Live execution is disabled. Use Bybit Futures Demo only "
                "(dry_run=false, exchange.demo_trading=true)."
            )
        self._leverage_tiers = {}
        self._funding_reserves = {}
        self._last_funding_refresh = None
        self._verified_trade_ids = set()
        self._leverage_verification_failed = set()
        self._orderbook_samples = {}
        self._last_orderbook_sample = {}

    def bot_start(self, **kwargs):
        """Load exchange risk tiers once; no Demo entry without authoritative tier data."""
        exchange = getattr(self.dp, "_exchange", None)
        runmode = getattr(self.config.get("runmode"), "value", "")
        if runmode in ("backtest", "hyperopt"):
            self._leverage_tiers = getattr(exchange, "_leverage_tiers", {}) or {}
            return
        loader = getattr(exchange, "load_leverage_tiers", None)
        if not callable(loader):
            raise OperationalException("Bybit leverage-tier API unavailable; entries disabled.")
        try:
            self._leverage_tiers = loader() or {}
        except Exception as exc:
            raise OperationalException(
                "Cannot load Bybit maintenance-margin tiers; entries disabled."
            ) from exc
        for pair in self.config["exchange"].get("pair_whitelist", []):
            if not self._leverage_tiers.get(pair):
                raise OperationalException(
                    f"No Bybit maintenance-margin tiers for {pair}; entries disabled."
                )
            self._funding_reserves[pair] = risk.FUNDING_RESERVE_PER_8H
        for trade in Trade.get_trades_proxy(is_open=True):
            if self._verify_exchange_leverage(
                trade.pair, "short" if trade.is_short else "long"
            ):
                self._verified_trade_ids.add(trade.id)
            else:
                self._leverage_verification_failed.add(trade.id)

    def bot_loop_start(self, current_time, **kwargs):
        """Refresh funding estimates at most once per minute, not on every trade callback."""
        runmode = getattr(self.config.get("runmode"), "value", "")
        if runmode not in ("live", "dry_run"):
            return
        self._sample_orderbooks(current_time)
        if (
            self._last_funding_refresh is not None
            and current_time - self._last_funding_refresh < timedelta(minutes=1)
        ):
            return
        self._last_funding_refresh = current_time
        for pair in self.config["exchange"].get("pair_whitelist", []):
            try:
                data = self.dp.funding_rate(pair) or {}
                rate = data.get("fundingRate")
                if risk.finite(rate):
                    self._funding_reserves[pair] = max(
                        risk.FUNDING_RESERVE_PER_8H, abs(float(rate))
                    )
                else:
                    self._funding_reserves[pair] = risk.FUNDING_RESERVE_PER_8H
            except Exception:
                # A conservative reserve is used if the funding feed is temporarily absent.
                self._funding_reserves[pair] = risk.FUNDING_RESERVE_PER_8H

    def _sample_orderbooks(self, current_time):
        """Poll Bybit L2 depth every 10 seconds; failed samples invalidate confirmation."""
        for pair in self.config["exchange"].get("pair_whitelist", []):
            previous_time = self._last_orderbook_sample.get(pair)
            if previous_time is not None and current_time - previous_time < timedelta(seconds=10):
                continue
            self._last_orderbook_sample[pair] = current_time
            history = self._orderbook_samples.setdefault(pair, deque(maxlen=3))
            previous = history[-1] if history and isinstance(history[-1], dict) else None
            try:
                book = self.dp.orderbook(pair, 10)
                snapshot = orderbook_analysis.analyze_orderbook(book, previous=previous)
                if snapshot is None:
                    raise ValueError("incomplete or invalid order book")
                snapshot["timestamp"] = current_time
                history.append(snapshot)
            except Exception:
                history.append(None)
                logger.warning("Order-book sample unavailable for %s; directional entries blocked", pair, exc_info=True)

    def _book_confirms_direction(self, pair, side, current_time):
        history = list(self._orderbook_samples.get(pair, []))
        return orderbook_analysis.direction_confirms(history, side, current_time)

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

    def informative_pairs(self):
        pairs = self.config["exchange"].get("pair_whitelist", [])
        return [(pair, timeframe) for pair in pairs for timeframe in ("1h", "4h")]

    def populate_indicators(self, df, metadata):
        for timeframe in ("1h", "4h"):
            informative = self.dp.get_pair_dataframe(pair=metadata["pair"], timeframe=timeframe)
            if informative is None or informative.empty:
                df[f"ema20_{timeframe}"] = float("nan")
                df[f"ema50_{timeframe}"] = float("nan")
                df[f"ema200_{timeframe}"] = float("nan")
                continue
            informative = informative.copy()
            informative["ema20"] = ta.EMA(informative, timeperiod=20)
            informative["ema50"] = ta.EMA(informative, timeperiod=50)
            informative["ema200"] = ta.EMA(informative, timeperiod=200)
            df = merge_informative_pair(df, informative, self.timeframe, timeframe, ffill=True)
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
        if "trades" in df.columns:
            df["aggressive_buy_ratio"] = df["trades"].apply(
                orderbook_analysis.aggressive_buy_ratio
            )
        else:
            # Missing public trade flow must never be treated as neutral confirmation.
            df["aggressive_buy_ratio"] = float("nan")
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
            logger.warning("ENTRY BLOCKED %s: Bybit maximum leverage is below 100x", pair)
            raise OperationalException(f"{pair}: 100x leverage is unavailable.")
        return risk.MAX_LEVERAGE

    def _latest_atr(self, pair):
        dataframe, _ = self.dp.get_analyzed_dataframe(pair, self.timeframe)
        if dataframe is None or dataframe.empty:
            return None
        value = dataframe.iloc[-1].get("atr")
        return float(value) if risk.finite(value) and value > 0 else None

    def _maintenance_margin_rate(self, pair, notional):
        tiers = self._leverage_tiers.get(pair)
        rate = risk.maintenance_margin_rate_for_notional(tiers, notional)
        # Historical backtests may not carry exchange tiers; use the conservative
        # test-only assumption there. Demo entries never use this fallback.
        runmode = getattr(self.config.get("runmode"), "value", "")
        if rate is None and runmode in ("backtest", "hyperopt"):
            return risk.MAINTENANCE_MARGIN_RATE_FALLBACK
        return rate

    def _funding_reserve(self, pair):
        value = self._funding_reserves.get(pair, risk.FUNDING_RESERVE_PER_8H)
        return value if risk.finite(value) and value >= 0 else risk.FUNDING_RESERVE_PER_8H

    def _verify_exchange_leverage(self, pair, side):
        """Read the actual open Bybit position and require the exchange-reported 100x."""
        try:
            exchange = getattr(self.dp, "_exchange", None)
            fetch_positions = getattr(exchange, "fetch_positions", None)
            if not callable(fetch_positions):
                return False
            positions = fetch_positions(pair) or []
            for position in positions:
                if position.get("symbol") != pair or position.get("side") != side:
                    continue
                info = position.get("info") or {}
                contracts = position.get("contracts")
                leverage = position.get("leverage")
                if leverage is None:
                    leverage = info.get("leverage")
                # Some CCXT exchange responses omit leverage but expose initial margin %.
                if leverage is None:
                    initial_margin_pct = position.get("initialMarginPercentage")
                    if initial_margin_pct is None:
                        initial_margin_pct = info.get("initialMarginPercentage")
                    try:
                        initial_margin_pct = float(initial_margin_pct)
                        if initial_margin_pct > 0:
                            leverage = 1.0 / initial_margin_pct
                    except (TypeError, ValueError):
                        leverage = None
                # CCXT normalizes these to numbers, but raw exchange payloads may use strings.
                try:
                    contracts = float(contracts)
                    leverage = float(leverage)
                except (TypeError, ValueError):
                    continue
                if (
                    risk.finite(contracts) and abs(contracts) > 0
                    and risk.finite(leverage)
                    and abs(leverage - risk.MAX_LEVERAGE) <= 1e-9
                ):
                    return True
            return False
        except Exception:
            logger.exception("Could not verify exchange-reported leverage for %s", pair)
            return False

    def order_filled(self, pair, trade, order, current_time, **kwargs):
        """Verify the exchange position leverage immediately after an entry fill."""
        runmode = getattr(self.config.get("runmode"), "value", "")
        if runmode in ("backtest", "hyperopt") or not getattr(trade, "is_open", False):
            return
        if self._verify_exchange_leverage(
            pair, "short" if trade.is_short else "long"
        ):
            self._verified_trade_ids.add(trade.id)
            self._leverage_verification_failed.discard(trade.id)
        else:
            self._leverage_verification_failed.add(trade.id)
            logger.error(
                "EXCHANGE LEVERAGE NOT VERIFIED for %s trade=%s; emergency exit requested",
                pair, trade.id,
            )

    def _daily_pnl(self, current_time):
        day = current_time.astimezone(timezone.utc).replace(
            hour=0, minute=0, second=0, microsecond=0
        )
        closed = Trade.get_trades_proxy(is_open=False, close_date=day)
        day_pnl = sum(float(t.close_profit_abs or 0.0) for t in closed)
        runmode = getattr(self.config.get("runmode"), "value", "")
        if runmode in ("backtest", "hyperopt"):
            return day_pnl if risk.finite(day_pnl) else None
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
        book = self.dp.orderbook(pair, 10)
        metrics = orderbook_analysis.analyze_orderbook(book)
        if metrics is None:
            return False
        return (
            metrics["spread_pct"] <= risk.MAX_SPREAD_PCT
            and metrics["bid_depth"] >= notional * risk.MIN_BOOK_DEPTH_MULTIPLE
            and metrics["ask_depth"] >= notional * risk.MIN_BOOK_DEPTH_MULTIPLE
        )

    def custom_stake_amount(
        self, pair, current_time, current_rate, proposed_stake, min_stake,
        max_stake, leverage, entry_tag, side, **kwargs
    ):
        # Freqtrade falls back to proposed_stake if this callback raises.
        # Therefore every failure here must return 0 explicitly.
        try:
            if not risk.finite(leverage) or abs(float(leverage) - risk.MAX_LEVERAGE) > 1e-9:
                return 0.0
            atr = self._latest_atr(pair)
            if atr is None or not risk.finite(current_rate) or current_rate <= 0:
                return 0.0
            raw_stop_distance_pct = (atr * risk.ATR_STOP_MULTIPLIER) / float(current_rate)
            if not risk.MIN_STOP_PRICE_DISTANCE <= raw_stop_distance_pct <= risk.MAX_STOP_PRICE_DISTANCE:
                return 0.0

            equity = self.wallets.get_total_stake_amount()
            open_trades = Trade.get_trades_proxy(is_open=True)
            allocated_margin = sum(float(t.stake_amount) for t in open_trades)
            remaining_margin = risk.margin_budget(equity, allocated_margin)
            available_margin = min(float(max_stake), remaining_margin)
            # Size against the widest exchange-side stop. The ATR stop can tighten
            # later, but risk sizing must not depend on that callback being applied
            # before the initial on-exchange stop is installed.
            return risk.stake_for_risk(
                equity=equity,
                stop_distance_pct=risk.MAX_STOP_PRICE_DISTANCE,
                leverage=float(leverage),
                min_stake=min_stake,
                available_margin=available_margin,
                funding_reserve=self._funding_reserve(pair),
            )
        except Exception:
            logger.exception("ENTRY BLOCKED %s: stake/risk calculation failed", pair)
            return 0.0

    def confirm_trade_entry(
        self, pair, order_type, amount, rate, time_in_force,
        current_time, entry_tag, side, **kwargs
    ):
        try:
            if side not in ("long", "short") or not risk.finite(amount) or amount <= 0:
                return False
            if not risk.finite(rate) or rate <= 0:
                return False

            # One position per pair. Freqtrade remains the sole order-state manager.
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
            raw_stop_distance_pct = (atr * risk.ATR_STOP_MULTIPLIER) / float(rate)
            if not risk.MIN_STOP_PRICE_DISTANCE <= raw_stop_distance_pct <= risk.MAX_STOP_PRICE_DISTANCE:
                return False
            stop = risk.stop_price(float(rate), atr, side)
            if stop is None:
                return False

            notional = float(amount) * float(rate)
            mmr = self._maintenance_margin_rate(pair, notional)
            if mmr is None:
                logger.warning("ENTRY BLOCKED %s: no matching Bybit risk tier for %.4f USDT", pair, notional)
                return False
            safe_stop = risk.liquidation_safe_stop_price(
                float(rate), side, risk.MAX_LEVERAGE, mmr
            )
            if safe_stop is None:
                return False
            if (side == "long" and stop <= safe_stop) or (
                side == "short" and stop >= safe_stop
            ):
                logger.warning("ENTRY BLOCKED %s: ATR stop breaches tier-based liquidation buffer", pair)
                return False

            stake = notional / risk.MAX_LEVERAGE
            funding_reserve = self._funding_reserve(pair)
            estimated = risk.estimate_pnl(
                stake, risk.MAX_LEVERAGE, float(rate), float(stop), side,
                funding_rate_per_8h=funding_reserve,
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
            if runmode in ("live", "dry_run"):
                if not self._book_is_liquid(pair, notional):
                    logger.warning("ENTRY BLOCKED %s: spread/depth check failed", pair)
                    return False
                if not self._book_confirms_direction(pair, side, current_time):
                    logger.info("ENTRY BLOCKED %s %s: order-book direction confirmation missing", pair, side)
                    return False

            logger.info(
                "ENTRY ESTIMATE %s %s 100x: notional=%.4f, margin=%.4f, "
                "MMR=%.5f, estimated_net_loss=%.6f, entry_cost=%.6f, "
                "exit_cost=%.6f, funding_reserve=%.6f",
                pair, side, notional, stake, mmr, estimated["net_pnl"],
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
                logger.error("%s has unexpected local leverage; requesting emergency exit", pair)
                return "leverage_mismatch_emergency_exit"
            runmode = getattr(self.config.get("runmode"), "value", "")
            if runmode not in ("backtest", "hyperopt") and trade.id not in self._verified_trade_ids:
                if not self._verify_exchange_leverage(
                    pair, "short" if trade.is_short else "long"
                ):
                    self._leverage_verification_failed.add(trade.id)
                    return "exchange_leverage_unverified_emergency_exit"
                self._verified_trade_ids.add(trade.id)
                self._leverage_verification_failed.discard(trade.id)
            day_pnl = self._daily_pnl(current_time)
            equity_now = self.wallets.get_total_stake_amount()
            if day_pnl is None or not risk.finite(equity_now) or equity_now <= 0:
                logger.critical("RISK HALT: daily PnL/equity unavailable; emergency exit %s", pair)
                return "risk_data_unavailable_emergency_exit"
            if day_pnl <= -(equity_now * risk.DAILY_LOSS):
                logger.critical("DAILY LOSS LIMIT reached; emergency exit %s", pair)
                return "daily_loss_limit_emergency_exit"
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
                funding_rate_per_8h=self._funding_reserve(pair),
                funding_periods=funding_periods,
            )
            if estimated is None:
                return None
            equity = self.wallets.get_total_stake_amount()
            target = equity * risk.TARGET_NET_PROFIT_EQUITY
            target_price = risk.net_profit_target_price(
                entry_price=float(trade.open_rate),
                side="short" if trade.is_short else "long",
                stake=float(trade.stake_amount),
                leverage=float(trade.leverage),
                target_net_pnl=target,
                funding_reserve=self._funding_reserve(pair) * funding_periods,
            )
            price_target_reached = (
                target_price is not None
                and (
                    (trade.is_short and float(current_rate) <= target_price)
                    or (not trade.is_short and float(current_rate) >= target_price)
                )
            )
            if price_target_reached and estimated["net_pnl"] >= target:
                logger.info(
                    "EXIT ESTIMATE %s: target_price=%.8f gross=%.6f, costs=%.6f, "
                    "net=%.6f, target=%.6f",
                    pair, target_price, estimated["gross_pnl"], estimated["total_costs"],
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
                funding_rate_per_8h=self._funding_reserve(pair),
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
