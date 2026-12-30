"use strict";
const BASE_URL = "https://api.bybit.com";
async function request(path, params, fetchImpl = fetch) {
  const url = new URL(path, BASE_URL);
  url.search = new URLSearchParams(params);
  const response = await fetchImpl(url.toString(), { method: "GET", cache: "no-store" });
  if (!response.ok) throw new Error("Bybit market request failed: HTTP " + response.status);
  const payload = await response.json();
  if (payload.retCode !== 0 || !payload.result) throw new Error("Invalid Bybit market response: " + (payload.retMsg || "unknown error"));
  return payload.result;
}
async function fetchKlines(symbol, interval, limit = 250, fetchImpl = fetch) {
  if (!/^[A-Z0-9]+$/.test(symbol)) throw new Error("Invalid symbol");
  if (!["15", "60", "240"].includes(String(interval))) throw new Error("Unsupported timeframe");
  const result = await request("/v5/market/kline", { category: "linear", symbol, interval: String(interval), limit: String(limit) }, fetchImpl);
  if (!Array.isArray(result.list)) throw new Error("Invalid candle list");
  const duration = Number(interval) * 60000;
  return result.list.map(r => ({ startTime: Number(r[0]), open: Number(r[1]), high: Number(r[2]), low: Number(r[3]), close: Number(r[4]), volume: Number(r[5]) }))
    .filter(c => [c.startTime, c.open, c.high, c.low, c.close, c.volume].every(Number.isFinite) && c.open > 0 && c.low > 0 && c.high >= c.low && c.volume >= 0 && c.startTime + duration <= Date.now())
    .sort((a, b) => a.startTime - b.startTime);
}
async function fetchOrderBook(symbol, fetchImpl = fetch) {
  if (!/^[A-Z0-9]+$/.test(symbol)) throw new Error("Invalid symbol");
  const result = await request("/v5/market/orderbook", { category: "linear", symbol, limit: "50" }, fetchImpl);
  if (!Array.isArray(result.b) || !Array.isArray(result.a)) throw new Error("Invalid order book");
  return { bids: result.b.map(([price, size]) => [Number(price), Number(size)]), asks: result.a.map(([price, size]) => [Number(price), Number(size)]), timestamp: Number(result.ts) };
}
async function fetchRecentTrades(symbol, fetchImpl = fetch) {
  if (!/^[A-Z0-9]+$/.test(symbol)) throw new Error("Invalid symbol");
  const result = await request("/v5/market/recent-trade", { category: "linear", symbol, limit: "100" }, fetchImpl);
  if (!Array.isArray(result.list)) throw new Error("Invalid recent-trade list");
  return result.list.map(t => ({ price: Number(t.price), size: Number(t.size), side: t.side, timestamp: Number(t.time) }))
    .filter(t => t.price > 0 && t.size > 0 && Number.isFinite(t.timestamp) && (t.side === "Buy" || t.side === "Sell"));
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