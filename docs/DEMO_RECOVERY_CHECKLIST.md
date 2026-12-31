# Demo recovery and order-safety checklist

> **Legacy document.** This checklist applies only to the separate Docker/Freqtrade runtime in this repository. The active Algo Bot runtime is the Cloudflare Worker with a Safari browser scanner; it does not use the Freqtrade SQLite database or VPS process. Do not use this document as proof that the active browser runtime has restart recovery.

## What the repository currently relies on

The legacy Docker profile uses Freqtrade as its trading runtime. It is not the active Cloudflare/Safari runtime. It must not add a second
order manager or a parallel exchange-reconciliation engine. Trade persistence
is configured through Freqtrade's SQLite database at
`/freqtrade/user_data/trades.sqlite`; the database is stored under the mounted
`user_data` directory.

Freqtrade remains responsible for exchange precision, minimum amount/notional
validation, order lifecycle handling, and restoring its persisted trade state.
The custom strategy risk module is an additional entry gate, not a replacement
for those engine checks.

## Required Demo restart checks

After an unplanned restart, do not assume that a clean process start proves
that exchange and local state agree. Before considering the Demo runtime
verified, check all of the following against the same Bybit Demo account:

1. The Freqtrade SQLite database exists and can be opened.
2. Every locally open trade has a corresponding exchange position or Spot
   inventory, as appropriate for the selected trading mode.
3. Every exchange open order is explainable by a local trade/order managed by
   this bot. Unknown orders or unexplained exposure require a manual hold.
4. Entry orders left open during shutdown are inspected before new entries are
   enabled.
5. Protective stop orders are present on the exchange for every open Futures
   position; a missing or ambiguous stop blocks new entries.
6. Partial fills are reconciled against the exchange's actual filled quantity
   and remaining quantity, not inferred from a local submit response.
7. If exchange history, balances, or order status cannot be fetched, keep the
   bot paused and investigate. Do not silently classify missing data as safe.

## Order constraints

Do not copy a second exchange precision/minimum-order implementation from the
separate research runtime. Freqtrade's exchange layer owns market precision
and minimum order checks. Keep the strategy stake calculation conservative:
reject invalid/non-finite equity, PnL, minimum stake, and open-trade counts;
cap the stake at the configured strategy maximum; and reject a stake below the
exchange-provided minimum.

## Verification boundary

The unit tests cover the local risk gate, Demo configuration invariants, and
the web UI's handling of an unavailable API. They do not prove Bybit Demo
order execution, partial-fill reconciliation, exchange-side stop persistence,
or restart recovery. Those require a controlled Bybit Demo integration test
with actual exchange responses. Do not enable Live trading as part of this
checklist.

## Reference projects reviewed

The following active open-source trading projects were reviewed for architecture
and safety patterns. No source code was copied:

- [Freqtrade](https://github.com/freqtrade/freqtrade): SQLite trade persistence,
  exchange-aware order handling, strategy protections, and FreqAI as an optional
  model layer. This is the runtime already used by Algo Bot, so its native
  capabilities should be preferred over duplicate custom components.
- [NautilusTrader](https://github.com/nautechsystems/nautilus_trader):
  event-driven lifecycle, explicit venue adapters, and separation between
  strategy control and execution. The useful principle here is clear ownership
  and reconciliation boundaries, not importing another engine.
- [Hummingbot](https://github.com/hummingbot/hummingbot): reusable order
  lifecycle executors and position-level triple-barrier risk controls. The
  applicable lesson is to test order state transitions and protective exits
  independently from signal generation.

These references informed the checklist and test boundaries only. They are not
new runtime dependencies.
