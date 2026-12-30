# Browser Engine (Safari prototype)

Independent browser-side prototype. It does not import, replace, or modify Freqtrade.

## Current scope
- Reads public Bybit linear-market candles for BTCUSDT and ETHUSDT.
- Calculates EMA20/50/200, RSI, ATR, ADX, ROC, volume ratio and prior 20-candle breakout levels.
- Evaluates the existing 15m + 1h + 4h direction rules.
- Includes a separate browser-side risk calculation module with current numeric limits.
- Runs only while the page is open. It is not a background service; iOS may suspend Safari.

## Deliberate safety boundary
This prototype is READ ONLY. It does not authenticate, place orders, cancel orders, read account balances, or simulate fills. Existing entries also require aggressive trade-flow and three fresh order-book confirmations. Those feeds are not wired into this prototype, so entry signals fail closed.

No Bybit API key or secret is accepted or stored here. A trading secret in page JavaScript or browser storage would be exposed to scripts running in that page. Order execution must not be added until a safer credential boundary is agreed and tested.

## Open
When served by the existing Nginx site, open /browser-engine/. This prototype uses Bybit public market data. Bybit documents that Demo public market data uses the mainnet public data endpoints, while private Demo requests use the Demo endpoint.

## Not ready for trading
Do not remove the old Freqtrade engine. This prototype is not authorized to trade and does not guarantee continuous execution in Safari.