# 100x Bybit Demo risk model

> **Legacy Freqtrade strategy model.** These calculations describe `user_data/strategies/` only. The active Worker uses the independent risk constants and checks in `worker.js`; do not assume the two implementations are identical.

## Execution contract

This strategy is allowed only when all of the following are true:

- Bybit exchange adapter.
- Bybit Demo mode enabled and Freqtrade dry-run disabled (Bybit Demo and Freqtrade dry-run are mutually exclusive).
- Futures + isolated margin.
- The selected Bybit risk tier supports 100x for the proposed notional.
- A current Bybit maintenance-margin tier is available for the pair and notional.
- The ATR stop remains inside the buffered liquidation boundary.
- Account, PnL, order-book and funding inputs pass finite-value checks.

A failed or missing check means no new order. Freqtrade remains the only order manager and owns order retries, partial fills, precision, minimum amounts, persistence and restart reconciliation.

## Capital allocation and loss limits

Let:

- (E) = current account equity in USDT.
- (M_o) = sum of isolated collateral already allocated to open trades.
- (L) = 100 leverage.
- (d) = stop distance as a fraction of entry price.
- (f) = estimated taker fee rate per side.
- (s) = estimated slippage rate per side.
- (u) = funding reserve per 8-hour interval.

The total collateral cap is:

[
M_{available} = \max(0, 0.50E - M_o)
]

The estimated loss fraction of collateral at the stop is:

[
q = L(d + 2(f+s) + u)
]

The position collateral is capped by:

[
M = \min\left(M_{available}, \frac{0.005E}{q}\right)
]

The result is also checked against the exchange minimum stake. If the exchange minimum exceeds the risk-sized amount, the trade is skipped. Therefore, 50% is a maximum shared margin budget, not an instruction to spend the entire half-balance on every position.

The daily entry gate blocks new positions when realized plus estimated open PnL reaches -2% of equity.

## Stop and liquidation boundary

The raw ATR stop distance is (1.5 \times ATR). Entries are rejected if that distance is outside the configured 0.05%-0.30% underlying-price range.

The selected Bybit risk tier provides the maintenance-margin rate (MMR). The conservative isolated estimate is:

Long:

[
P_{liq} = P_{entry}\left(1 - \frac{1}{L} + MMR\right)
]

Short:

[
P_{liq} = P_{entry}\left(1 + \frac{1}{L} - MMR\right)
]

The Freqtrade liquidation buffer is 20% of the distance between entry and estimated liquidation. The proposed stop must remain inside this buffered boundary. The exchange-reported liquidation price after fill is authoritative; the pre-entry calculation is an estimate, not a guarantee.

## PnL and exit-cost estimate

For each candidate exit the estimator calculates:

- Gross directional PnL on leveraged notional.
- Entry fee estimate.
- Exit fee estimate.
- Slippage estimate on both sides.
- Funding reserve, charged conservatively even when the position might otherwise receive funding.
- Estimated net PnL after all estimated costs.

The funding feed is refreshed periodically. When it is missing, a fixed reserve is used. Actual fee tier, funding settlement and fill prices can differ from these estimates.

The take-profit gate requires estimated net PnL to exceed 0.1% of current equity. A separate emergency PnL gate requests an exit when the estimated loss reaches the per-trade risk budget. The exchange-side stop remains the primary protective order.

## What has not been proven

Unit tests validate deterministic calculations and signal rules. They do not prove:

- Bybit Demo accepts 100x for BTCUSDT and ETHUSDT on the connected account.
- Actual order placement, stop-loss placement and stop persistence.
- Partial-fill reconciliation or restart recovery.
- Realized fee/funding accuracy or slippage under volatile conditions.
- Strategy profitability.

Before any live consideration, run backtests, lookahead analysis, dry-run-independent Bybit Demo integration checks, and extended Demo forward testing. Do not treat a successful unit test as proof of trading safety or profitability.
