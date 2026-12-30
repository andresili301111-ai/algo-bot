"use strict";
const BASE_URL = "https://api.bybit.com";
const REQUEST_TIMEOUT_MS = 10000;
async function request(path, params, fetchImpl = fetch) {
  const url = new URL(path, BASE_URL);
  url.search = new URLSearchParams(params);
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS) : null;
  try {
    const response = await fetchImpl(url.toString(), { method: "GET", cache: "no-store", ...(controller ? { signal: controller.signal } : {}) });
    if (!response || !response.ok) throw new Error("Bybit market request failed: HTTP " + (response ? response.status : "no response"));
    const payload = await response.json();
    if (!payload || payload.retCode !== 0 || !payload.result) throw new Error("Invalid Bybit market response: " + (payload && payload.retMsg || "unknown error"));
    return payload.result;
  } catch (error) {
    if (error && error.name === "AbortError") throw new Error("Bybit public request timed out after 10 seconds");
    throw error;
  } finally { if (timer !== null) clearTimeout(timer); }
}
async function fetchKlines(symbol, interval, limit = 250, fetchImpl = fetch) {
  if (!/^[A-Z0-9]+$/.test(symbol)) throw new Error("Invalid symbol");
  if (!["15", "60", "240"].includes(String(interval))) throw new Error("Unsupported timeframe");
  const result = await request("/v5/market/kline", { category: "linear", symbol, interval: String(interval), limit: String(limit) }, fetchImpl);
  if (!Array.isArray(result.list)) throw new Error("Invalid candle list");
  const duration = Number(interval) * 60000;
  const candles = result.list.map(r => ({ startTime: Number(r[0]), open: Number(r[1]), high: Number(r[2]), low: Number(r[3]), close: Number(r[4]), volume: Number(r[5]) }))
    .filter(c => [c.startTime, c.open, c.high, c.low, c.close, c.volume].every(Number.isFinite) && c.open > 0 && c.close > 0 && c.low > 0 && c.high >= Math.max(c.open, c.close, c.low) && c.low <= Math.min(c.open, c.close) && c.volume >= 0 && c.startTime + duration <= Date.now())
    .sort((a, b) => a.startTime - b.startTime);
  if (!candles.length) throw new Error("No valid closed candles returned for " + symbol);
  if (Date.now() - (candles[candles.length - 1].startTime + duration) > duration * 2)
    throw new Error("Latest closed candle is stale for " + symbol + " (" + interval + "m)");
  return candles;
}
async function fetchOrderBook(symbol, fetchImpl = fetch) {
  if (!/^[A-Z0-9]+$/.test(symbol)) throw new Error("Invalid symbol");
  const result = await request("/v5/market/orderbook", { category: "linear", symbol, limit: "50" }, fetchImpl);
  if (!Array.isArray(result.b) || !Array.isArray(result.a)) throw new Error("Invalid order book");
  const bids = result.b.map(([price, size]) => [Number(price), Number(size)]).filter(x => x.every(Number.isFinite) && x[0] > 0 && x[1] > 0);
  const asks = result.a.map(([price, size]) => [Number(price), Number(size)]).filter(x => x.every(Number.isFinite) && x[0] > 0 && x[1] > 0);
  const timestamp = Number(result.ts);
  if (!bids.length || !asks.length || !Number.isFinite(timestamp) || timestamp <= 0) throw new Error("Invalid or empty order book");
  return { bids, asks, timestamp };
}
async function fetchRecentTrades(symbol, fetchImpl = fetch) {
  if (!/^[A-Z0-9]+$/.test(symbol)) throw new Error("Invalid symbol");
  const result = await request("/v5/market/recent-trade", { category: "linear", symbol, limit: "100" }, fetchImpl);
  if (!Array.isArray(result.list)) throw new Error("Invalid recent-trade list");
  return result.list.map(t => ({ price: Number(t.price), size: Number(t.size), side: t.side, timestamp: Number(t.time) }))
    .filter(t => t.price > 0 && t.size > 0 && Number.isFinite(t.price) && Number.isFinite(t.size) && Number.isFinite(t.timestamp) && t.timestamp > 0 && (t.side === "Buy" || t.side === "Sell"));
}
async function fetchMarketConfirmation(symbol, fetchImpl = fetch) {
  const [book, trades] = await Promise.all([fetchOrderBook(symbol, fetchImpl), fetchRecentTrades(symbol, fetchImpl)]);
  return { book, trades };
}
async function loadMarketFrames(symbol, fetchImpl = fetch) {
  const [m15, h1, h4] = await Promise.all([fetchKlines(symbol, "15", 250, fetchImpl), fetchKlines(symbol, "60", 250, fetchImpl), fetchKlines(symbol, "240", 250, fetchImpl)]);
  return { m15, h1, h4 };
}
if (typeof window !== "undefined") Object.assign(window, { fetchKlines, fetchOrderBook, fetchRecentTrades, fetchMarketConfirmation, loadMarketFrames });
if (typeof module !== "undefined") module.exports = { fetchKlines, fetchOrderBook, fetchRecentTrades, fetchMarketConfirmation, loadMarketFrames };