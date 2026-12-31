# Risk, recovery and multi-timeframe hardening

> **Legacy Freqtrade notes.** This file documents the dormant Docker/Freqtrade implementation, not the active Cloudflare Worker + Safari execution path.

Daily-loss circuit breaker now requests emergency exits for open trades when the configured threshold is reached. If daily PnL or equity cannot be verified, the strategy requests an emergency exit. Entry sizing remains fail-closed and retains per-trade risk, aggregate margin, open-trade count, one-position-per-pair, leverage-tier, liquidity and funding checks. Added exchange-fetched 1h and 4h informative candles; the 15m signal requires EMA20/50/200 alignment on both higher timeframes. Missing higher-timeframe data blocks entries. Freqtrade remains the sole order lifecycle and trade persistence manager; Docker restart policy and SQLite are retained.

## Demo verification required
Confirm Demo-only credentials without withdrawal permission. Verify exchange-side protective stops, partial fills, reconnects and restart recovery with open Demo positions. Confirm VPS Docker starts on host boot and ./user_data is persistent. No live trading is enabled or tested by this change.
