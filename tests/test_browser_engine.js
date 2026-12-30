const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const core = require("../browser-engine/core.js");
const risk = require("../browser-engine/risk.js");
const bybit = require("../browser-engine/bybit-public.js");

assert.deepEqual(core.ema([1, 2, 3, 4], 2).slice(1), [1.5, 2.5, 3.5]);
assert.equal(risk.entryAllowed(100, -1.99, 0), true);
assert.equal(risk.entryAllowed(100, -2, 0), false);
assert.equal(risk.entryAllowed(100, 0, 2), false);
assert.equal(risk.marginBudget(100, 20), 30);
assert.equal(risk.marginBudget(NaN, 0), 0);
assert(risk.stakeForRisk(100, 50, 0.001) > 0);
assert.equal(risk.stakeForRisk(100, 50, 0.004), 0);
assert.equal(risk.stakeForRisk(Infinity, 50, 0.003), 0);

const candles = [];
for (let i = 0; i < 260; i++) {
  const open = 100 + i * 0.1, close = open + 0.08;
  candles.push({ open, high: close + 0.05, low: open - 0.05, close, volume: 100 + (i % 7) });
}
const frame = core.analyzeCandles(candles);
assert.equal(frame.valid, true);
const blocked = core.evaluateSignals(frame, frame, frame, {});
assert.equal(blocked.long, false);
assert.equal(blocked.short, false);
assert.match(blocked.reason, /Вход заблокирован/);

const sandbox = {};
sandbox.window = sandbox;
vm.createContext(sandbox);
for (const file of ["core.js", "risk.js", "bybit-public.js"]) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../browser-engine", file), "utf8"), sandbox);
}
assert.equal(typeof sandbox.window.analyzeCandles, "function");
assert.equal(typeof sandbox.window.loadMarketFrames, "function");
assert.equal(typeof sandbox.window.entryAllowed, "function");

(async () => {
  const now = Date.now();
  const response = await bybit.fetchKlines("BTCUSDT", "15", 2, async url => {
    assert.match(url, /category=linear/);
    return { ok: true, json: async () => ({ retCode: 0, result: { list: [
      [String(now - 1800000), "101", "103", "100", "102", "10", "1020"],
      [String(now - 2700000), "100", "102", "99", "101", "9", "909"]
    ] } }) };
  });
  assert.equal(response.length, 2);
  assert(response[0].startTime < response[1].startTime);
  await assert.rejects(() => bybit.fetchKlines("BTCUSDT", "5", 2, async () => {}), /Unsupported timeframe/);

  const engineDir = path.join(__dirname, "../browser-engine");
  const source = fs.readdirSync(engineDir).map(file =>
    fs.statSync(path.join(engineDir, file)).isFile()
      ? fs.readFileSync(path.join(engineDir, file), "utf8") : ""
  ).join("\\n");
  assert(!source.includes("/v5/order/create"), "browser prototype must not place exchange orders");
  assert(!source.includes("localStorage") && !source.includes("sessionStorage"),
    "browser prototype must not persist credentials");
  assert(!source.includes("X-BAPI-API-KEY"), "browser prototype must not send private account requests");
  console.log("browser engine OK: indicators, risk gates, public data parsing and read-only boundary");
})().catch(error => { console.error(error); process.exitCode = 1; });
