# Browser Engine (Safari prototype)

Independent browser-side, read-only prototype. It does not import, replace, or modify Freqtrade.

## Current scope
- Reads public Bybit linear candles for BTCUSDT and ETHUSDT.
- Calculates EMA20/50/200, RSI, ATR, ADX, ROC, volume ratio and breakout levels.
- Evaluates existing 15m + 1h + 4h trend filters.
- Includes separate browser-side risk calculations.
- No exchange account credentials, private API calls, order creation, amendment, or cancellation.
- No simulated fills or fake orders.

## Safety boundary
Trade-flow and order-book confirmations are not wired; entry signals fail closed. This prototype is not a trading engine yet.

## Safari limitations
The page must remain open and foregrounded; iOS may suspend it anyway. It is not a 24/7 service.

## Open
When served by existing Nginx, open /browser-engine/. Public candles come from Bybit public market data.

## Not ready for trading
Do not remove the old Freqtrade engine. Keep this browser prototype read-only until account eligibility and a safe execution architecture are established.