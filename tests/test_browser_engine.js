const assert = require("node:assert/strict");
const core = require("../browser-engine/core.js");
const bybit = require("../browser-engine/bybit-public.js");
assert.deepEqual(core.ema([1, 2, 3, 4], 2).slice(1), [1.5, 2.5, 3.5]);
assert(Number.isNaN(core.ema([1, NaN, 3], 2)[1]));
assert.equal(core.rsi([10, 10, 10, 10, 10], 2)[4], 50);
assert.equal(core.rsi([10, 11, 12, 13, 14], 2)[4], 100);
const now = Date.now();
const candles = [];
for (let i = 0; i < 260; i++) { const open = 100 + i * 0.1, close = open + 0.08; candles.push({ startTime: now - (260 - i) * 900000, open, high: close + 0.05, low: open - 0.05, close, volume: 100 + (i % 7) }); }
assert.equal(core.analyzeCandles(candles).valid, true);
assert.equal(core.analyzeCandles(candles.slice(0, 100)).valid, false);
assert.equal(core.analyzeCandles([candles[1], candles[0], ...candles.slice(2)]).valid, false);
const book = { bids: [[100, 10], [99.9, 10]], asks: [[100.1, 2], [100.2, 2]], timestamp: now };
const trades = [{ price: 100, size: 5, side: "Buy", timestamp: now }, { price: 100, size: 1, side: "Sell", timestamp: now }];
const micro = core.analyzeMicrostructure(book, trades, now);
assert.equal(micro.valid, true);
assert(micro.aggressiveBuyRatio > 0.8);
assert(micro.imbalance > 0);
assert.equal(core.analyzeMicrostructure({ bids: [], asks: [], timestamp: now }, [], now).valid, false);
assert.equal(core.analyzeMicrostructure({ ...book, timestamp: now - 16000 }, trades, now).valid, false);
assert.equal(core.analyzeMicrostructure(book, [{ ...trades[0], timestamp: now - 61000 }], now).valid, false);
assert.equal(core.evaluateSignals(null, null, null, micro).long, false);
const validFrame = { valid: true, ema20: 3, ema50: 2, ema200: 1, adx: 30, volume: 10, volumeRatio: 2, atrPct: 0.001, bodyRatio: 0.5, close: 110, priorHigh: 109, priorLow: 90, atr: 1, closeLocation: 0.8, roc3: 0.01, rsi: 60 };
const validMicro = { valid: true, spreadPct: 0.0004, aggressiveBuyRatio: 0.7, imbalance: 0.2 };
assert.equal(core.evaluateSignals(validFrame, validFrame, validFrame, validMicro).long, true);
assert.match(core.evaluateSignals(validFrame, validFrame, validFrame, { ...validMicro, spreadPct: 0.0006 }).reason, /0,05%/);
(async () => {
  const response = await bybit.fetchKlines("BTCUSDT", "15", 2, async url => {
    assert.match(url, /category=linear/);
    return { ok: true, json: async () => ({ retCode: 0, result: { list: [
      [String(now - 1800000), "101", "103", "100", "102", "10", "1020"],
      [String(now - 2700000), "100", "102", "99", "101", "9", "909"]
    ] } }) };
  });
  assert.equal(response.length, 2);
  assert(response[0].startTime < response[1].startTime);
  await assert.rejects(() => bybit.fetchKlines("BTCUSDT", "15", 2, async () => ({
    ok: true, json: async () => ({ retCode: 0, result: { list: [[String(now - 8 * 3600000), "101", "103", "100", "102", "10", "1020"]] } })
  })), /stale/);
  await assert.rejects(() => bybit.fetchKlines("BTCUSDT", "5", 2, async () => {}), /Unsupported timeframe/);
  const market = await bybit.fetchMarketConfirmation("BTCUSDT", async url => ({
    ok: true, json: async () => url.includes("orderbook")
      ? { retCode: 0, result: { b: [["100", "3"]], a: [["101", "4"]], ts: String(now) } }
      : { retCode: 0, result: { list: [{ price: "100", size: "2", side: "Buy", time: String(now) }] } }
  }));
  assert.equal(market.book.bids[0][0], 100);
  assert.equal(market.trades[0].side, "Buy");
  const fs = require("node:fs"), path = require("node:path");
  const source = fs.readdirSync(path.join(__dirname, "../browser-engine")).map(file => fs.readFileSync(path.join(__dirname, "../browser-engine", file), "utf8")).join("\n");
  for (const forbidden of ["/v5/order/create", "localStorage", "sessionStorage", "X-BAPI-API-KEY", "/v5/order/cancel", "/v5/order/amend"])
    assert(!source.includes(forbidden), "read-only boundary violated: " + forbidden);
  assert(!source.includes("bybit-private"));
  console.log("browser engine OK: indicator validation, public market data, freshness guards and read-only boundary");
})().catch(error => { console.error(error); process.exitCode = 1; });