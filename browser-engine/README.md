# Browser Engine (Safari prototype)

Independent browser-side prototype; it does not import, replace, or modify Freqtrade.

## Current scope
- Reads public Bybit linear candles for BTCUSDT and ETHUSDT.
- Calculates EMA20/50/200, RSI, ATR, ADX, ROC, volume ratio and breakout levels.
- Evaluates existing 15m + 1h + 4h trend filters.
- Accepts Bybit Demo API credentials for a read-only wallet-balance connection test.
- Signs private Demo REST requests with Web Crypto HMAC-SHA256.
- Credentials are held only in active JavaScript memory; inputs are cleared after connection attempts; pagehide disconnects the client. No local/session storage, cookies, files, or logs are used.
- Private API base URL is hardcoded to https://api-demo.bybit.com. There is no live endpoint or live-mode switch.

## Safety boundary
This prototype does NOT place, amend, or cancel orders and does not run autonomous execution. Trade-flow and order-book confirmations are not wired; entry signals fail closed. Do not paste API credentials into chat. Use a dedicated Demo key with minimum required read/trade permissions and no withdrawal or transfer permissions. Page scripts can still access in-memory credentials while the page is running.

## Safari limitations
The page must remain open and foregrounded; iOS may suspend it anyway. Direct private API calls may fail because of CORS/preflight rules. If so, a no-server requirement prevents safely routing around that restriction. Never use a public CORS proxy for signed private requests.

## Open
When served by existing Nginx, open /browser-engine/. Public data uses Bybit public API; private balance checks go only to Bybit Demo REST.

## Not ready for trading
Do not remove the old Freqtrade engine. This browser prototype is not a 24/7 service and is not authorized to trade.