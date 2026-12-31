"use strict";
function ema(values, period) {
  const out = Array(values.length).fill(NaN);
  if (!Number.isInteger(period) || period < 1 || values.length < period || values.some(x => !Number.isFinite(x))) return out;
  let value = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  out[period - 1] = value;
  const alpha = 2 / (period + 1);
  for (let i = period; i < values.length; i++) out[i] = value = values[i] * alpha + value * (1 - alpha);
  return out;
}
function rsi(values, period = 14) {
  const out = Array(values.length).fill(NaN);
  if (!Number.isInteger(period) || period < 1 || values.length <= period || values.some(x => !Number.isFinite(x))) return out;
  let gain = 0, loss = 0;
  for (let i = 1; i <= period; i++) { const d = values[i] - values[i - 1]; gain += Math.max(d, 0); loss += Math.max(-d, 0); }
  gain /= period; loss /= period;
  out[period] = loss === 0 ? (gain === 0 ? 50 : 100) : 100 - 100 / (1 + gain / loss);
  for (let i = period + 1; i < values.length; i++) {
    const d = values[i] - values[i - 1];
    gain = (gain * (period - 1) + Math.max(d, 0)) / period;
    loss = (loss * (period - 1) + Math.max(-d, 0)) / period;
    out[i] = loss === 0 ? (gain === 0 ? 50 : 100) : 100 - 100 / (1 + gain / loss);
  }
  return out;
}
function atr(candles, period = 14) {
  const tr = candles.map((x, i) => i === 0 ? x.high - x.low : Math.max(x.high - x.low, Math.abs(x.high - candles[i - 1].close), Math.abs(x.low - candles[i - 1].close)));
  const out = Array(candles.length).fill(NaN);
  if (!Number.isInteger(period) || period < 1 || candles.length < period) return out;
  let value = tr.slice(0, period).reduce((a, b) => a + b, 0) / period;
  out[period - 1] = value;
  for (let i = period; i < tr.length; i++) out[i] = value = (value * (period - 1) + tr[i]) / period;
  return out;
}
function adx(candles, period = 14) {
  const n = candles.length, tr = Array(n).fill(0), plus = Array(n).fill(0), minus = Array(n).fill(0);
  for (let i = 1; i < n; i++) {
    const up = candles[i].high - candles[i - 1].high, down = candles[i - 1].low - candles[i].low;
    plus[i] = up > down && up > 0 ? up : 0; minus[i] = down > up && down > 0 ? down : 0;
    tr[i] = Math.max(candles[i].high - candles[i].low, Math.abs(candles[i].high - candles[i - 1].close), Math.abs(candles[i].low - candles[i - 1].close));
  }
  const dx = Array(n).fill(NaN), out = Array(n).fill(NaN);
  if (!Number.isInteger(period) || period < 1 || n <= 2 * period) return out;
  let trSum = 0, plusSum = 0, minusSum = 0;
  for (let i = 1; i <= period; i++) { trSum += tr[i]; plusSum += plus[i]; minusSum += minus[i]; }
  for (let i = period; i < n; i++) {
    if (i > period) { trSum += tr[i] - trSum / period; plusSum += plus[i] - plusSum / period; minusSum += minus[i] - minusSum / period; }
    const p = trSum ? 100 * plusSum / trSum : 0, m = trSum ? 100 * minusSum / trSum : 0;
    dx[i] = p + m ? 100 * Math.abs(p - m) / (p + m) : 0;
  }
  const first = 2 * period - 1;
  let value = dx.slice(period, first + 1).reduce((a, b) => a + b, 0) / period;
  out[first] = value;
  for (let i = first + 1; i < n; i++) out[i] = value = (value * (period - 1) + dx[i]) / period;
  return out;
}
function analyzeCandles(candles) {
  if (!Array.isArray(candles) || candles.length < 220) return { valid: false, reason: "Недостаточно закрытых свечей (нужно минимум 220)." };
  for (let i = 0; i < candles.length; i++) {
    const x = candles[i];
    if (!x || ![x.startTime, x.open, x.high, x.low, x.close, x.volume].every(Number.isFinite) || x.open <= 0 || x.close <= 0 || x.low <= 0 || x.high < Math.max(x.open, x.close, x.low) || x.low > Math.min(x.open, x.close) || x.volume < 0)
      return { valid: false, reason: "Обнаружены некорректные свечи." };
    if (i && x.startTime <= candles[i - 1].startTime) return { valid: false, reason: "Свечи не отсортированы или содержат дубликаты." };
  }
  const closes = candles.map(x => x.close);
  const e20 = ema(closes, 20), e50 = ema(closes, 50), e200 = ema(closes, 200), rs = rsi(closes), ats = atr(candles), ads = adx(candles);
  const i = candles.length - 1, last = candles[i], prior = candles.slice(i - 20, i);
  const priorHigh = Math.max(...prior.map(x => x.high)), priorLow = Math.min(...prior.map(x => x.low));
  const range = last.high - last.low, averageVolume = candles.slice(i - 19, i + 1).reduce((sum, x) => sum + x.volume, 0) / 20;
  const atrPct = ats[i] / last.close, values = [e20[i], e50[i], e200[i], rs[i], ats[i], ads[i], atrPct, averageVolume];
  const valid = values.every(Number.isFinite) && averageVolume > 0 && range > 0 && closes[i - 3] > 0;
  if (!valid) return { valid: false, reason: "Индикаторы не прошли проверку качества." };
  return { valid: true, reason: "OK", close: last.close, volume: last.volume, ema20: e20[i], ema50: e50[i], ema200: e200[i], rsi: rs[i], atr: ats[i], adx: ads[i], atrPct, roc3: last.close / closes[i - 3] - 1, volumeRatio: last.volume / averageVolume, priorHigh, priorLow, closeLocation: (last.close - last.low) / range, bodyRatio: Math.abs(last.close - last.open) / range };
}
function analyzeMicrostructure(book, trades, now = Date.now()) {
  if (!book || !Array.isArray(book.bids) || !Array.isArray(book.asks) || !Array.isArray(trades) || !book.bids.length || !book.asks.length)
    return { valid: false, reason: "Нет данных стакана или последних сделок." };
  if (!Number.isFinite(book.timestamp) || book.timestamp <= 0 || now - book.timestamp > 15000 || book.timestamp - now > 5000)
    return { valid: false, reason: "Стакан устарел или имеет неверную временную метку." };
  const bids = book.bids.filter(x => Array.isArray(x) && x.length >= 2 && x[0] > 0 && x[1] > 0 && x.every(Number.isFinite)).sort((a, b) => b[0] - a[0]).slice(0, 10);
  const asks = book.asks.filter(x => Array.isArray(x) && x.length >= 2 && x[0] > 0 && x[1] > 0 && x.every(Number.isFinite)).sort((a, b) => a[0] - b[0]).slice(0, 10);
  if (!bids.length || !asks.length || bids[0][0] >= asks[0][0]) return { valid: false, reason: "Стакан некорректен или пересечён." };
  const cleanTrades = trades.filter(t => t && Number.isFinite(t.price) && Number.isFinite(t.size) && Number.isFinite(t.timestamp) && t.price > 0 && t.size > 0 && t.timestamp > 0 && t.timestamp <= now + 5000 && now - t.timestamp <= 60000 && (t.side === "Buy" || t.side === "Sell"));
  if (!cleanTrades.length) return { valid: false, reason: "Нет свежих публичных сделок за последнюю минуту." };
  const bid = bids[0][0], ask = asks[0][0], mid = (bid + ask) / 2, spreadPct = (ask - bid) / mid;
  const bidDepth = bids.reduce((s, x) => s + x[0] * x[1], 0), askDepth = asks.reduce((s, x) => s + x[0] * x[1], 0);
  const depthTotal = bidDepth + askDepth;
  if (!Number.isFinite(depthTotal) || depthTotal <= 0) return { valid: false, reason: "Недостаточная глубина стакана." };
  const imbalance = (bidDepth - askDepth) / depthTotal;
  const buy = cleanTrades.filter(t => t.side === "Buy").reduce((s, t) => s + t.price * t.size, 0);
  const sell = cleanTrades.filter(t => t.side === "Sell").reduce((s, t) => s + t.price * t.size, 0);
  const total = buy + sell;
  if (!Number.isFinite(total) || total <= 0) return { valid: false, reason: "Недостаточный объём последних сделок." };
  return { valid: true, bid, ask, spreadPct, bidDepth, askDepth, imbalance, aggressiveBuyRatio: buy / total, tradeCount: cleanTrades.length, reason: "OK" };
}
function evaluateSignals(m15, h1, h4, micro) {
  const frames = [m15, h1, h4];
  if (frames.some(x => !x || !x.valid)) return { long: false, short: false, reason: "Нет корректных данных по всем таймфреймам." };
  if (!micro || !micro.valid) return { long: false, short: false, reason: "Анализ заблокирован: микроструктура рынка не прошла проверку." };
  if (micro.spreadPct > 0.0005) return { long: false, short: false, reason: "Анализ заблокирован: спред выше утверждённого лимита риска 0,05%." };
  const x = m15;
  const quality = x.adx >= 22 && x.volume > 0 && x.volumeRatio >= 1.2 && x.atrPct >= 0.0005 && x.atrPct <= 0.008 && x.bodyRatio >= 0.3;
  const longTrend = frames.every(y => y.ema20 > y.ema50 && y.ema50 > y.ema200);
  const shortTrend = frames.every(y => y.ema20 < y.ema50 && y.ema50 < y.ema200);
  const longBreak = x.close > x.priorHigh + 0.1 * x.atr && x.closeLocation >= 0.7 && x.close - x.priorHigh <= 1.5 * x.atr;
  const shortBreak = x.close < x.priorLow - 0.1 * x.atr && x.closeLocation <= 0.3 && x.priorLow - x.close <= 1.5 * x.atr;
  const longMom = x.roc3 > 0.001 && x.rsi >= 52 && x.rsi <= 72;
  const shortMom = x.roc3 < -0.001 && x.rsi >= 28 && x.rsi <= 48;
  const longFlow = micro.aggressiveBuyRatio >= 0.55 && micro.imbalance >= 0.05;
  const shortFlow = micro.aggressiveBuyRatio <= 0.45 && micro.imbalance <= -0.05;
  const long = quality && longTrend && longMom && longBreak && longFlow;
  const short = quality && shortTrend && shortMom && shortBreak && shortFlow;
  return { long, short, reason: long || short ? "Исследовательский кандидат сигнала; стратегия не утверждена и торговое исполнение отсутствует." : "Условия исследовательского фильтра не совпали." };
}
if (typeof window !== "undefined") Object.assign(window, { ema, rsi, atr, adx, analyzeCandles, analyzeMicrostructure, evaluateSignals });
if (typeof module !== "undefined") module.exports = { ema, rsi, atr, adx, analyzeCandles, analyzeMicrostructure, evaluateSignals };