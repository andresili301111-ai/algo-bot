"use strict";
const symbols = ["BTCUSDT", "ETHUSDT"];
let running = false, timer = null, scanning = false, tradingEnabled = false;
const output = document.getElementById("output"), runButton = document.getElementById("run");
function render(value) { output.textContent = value; }
function format(value, digits = 3) { return Number.isFinite(value) ? value.toFixed(digits) : "н/д"; }
async function tradingRequest(path,body){
  const response=await fetch("/demo/"+path,{method:"POST",credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json","Accept":"application/json"},body:JSON.stringify(body||{}),signal:AbortSignal.timeout(30000)});
  const data=await response.json().catch(()=>({error:"Некорректный ответ торгового Worker."}));
  if(!response.ok)throw new Error(data.error||("HTTP "+response.status));
  return data;
}
window.setTradingEnabled=value=>{tradingEnabled=value===true;if(tradingEnabled&&!running)start();if(!tradingEnabled&&running)stop();};
window.isTradingEnabled=()=>tradingEnabled;
window.triggerTradingScan=()=>{if(tradingEnabled)scan();};
async function scan() {
  if (scanning) return;
  scanning = true;
  render("Получение публичных рыночных данных…");
  const reports = [];
  try {
    for (const symbol of symbols) {
      try {
        const [frames, confirmation] = await Promise.all([window.loadMarketFrames(symbol), window.fetchMarketConfirmation(symbol)]);
        const m15 = window.analyzeCandles(frames.m15), h1 = window.analyzeCandles(frames.h1), h4 = window.analyzeCandles(frames.h4);
        const micro = window.analyzeMicrostructure(confirmation.book, confirmation.trades);
        const signal = window.evaluateSignals(m15, h1, h4, micro);
        if(tradingEnabled){
          let heartbeat;
          try{heartbeat=await tradingRequest("heartbeat",{});}catch(error){window.setTradingEnabled(false);throw error;}
          if(heartbeat.managed&&heartbeat.managed.length)reports.push("УПРАВЛЕНИЕ ПОЗИЦИЯМИ: "+JSON.stringify(heartbeat.managed));
          if(heartbeat.running===false){window.setTradingEnabled(false);reports.push("Риск-менеджер остановил торговый цикл.");}
          const side=signal.long?"long":signal.short?"short":null;
          if(side){
            try{
              const result=await tradingRequest("tick",{symbol,side,candleStart:frames.m15[frames.m15.length-1].startTime});
              reports.push(symbol+" · ОРДЕР BYBIT DEMO: "+JSON.stringify(result));
            }catch(error){reports.push(symbol+" · ВХОД ЗАБЛОКИРОВАН: "+error.message);}
          }
        }
        reports.push([
          symbol + " · " + (m15.valid && h1.valid && h4.valid ? "данные получены" : "ошибка качества данных"),
          "Цена: " + (m15.valid ? m15.close : "н/д"),
          "15m: RSI " + format(m15.rsi, 1) + " · ADX " + format(m15.adx, 1) + " · ATR " + format(m15.atrPct * 100, 3) + "%",
          "1h: EMA20/50/200 " + [h1.ema20, h1.ema50, h1.ema200].map(x => format(x, 2)).join(" / "),
          "4h: EMA20/50/200 " + [h4.ema20, h4.ema50, h4.ema200].map(x => format(x, 2)).join(" / "),
          "Стакан: " + (micro.valid ? "спред " + format(micro.spreadPct * 100, 3) + "% · дисбаланс " + format(micro.imbalance, 3) : micro.reason),
          "Поток сделок: " + (micro.valid ? "buy " + format(micro.aggressiveBuyRatio * 100, 1) + "% · " + micro.tradeCount + " сделок" : "н/д"),
          "Стратегия: " + (signal.long ? "LONG-кандидат" : signal.short ? "SHORT-кандидат" : "нет") + " — " + signal.reason
        ].join("\n"));
      } catch (error) { reports.push(symbol + "\nОшибка получения данных: " + error.message); }
    }
    render("ALGO BOT · BYBIT DEMO FUTURES\nПоследнее обновление: " + new Date().toLocaleString() + "\n\n" + reports.join("\n\n") +
      "\n\nТорговля: "+(tradingEnabled?"активна в Bybit Demo":"остановлена")+". Worker повторно проверяет каждый сигнал и риск перед ордером. Safari может приостановить вкладку в фоне.");
  } finally { scanning = false; }
}
function stop() {
  running = false;
  if (timer !== null) clearInterval(timer);
  timer = null;
  if (runButton) runButton.textContent = "Запустить мониторинг";
}
function start() {
  if (running) return;
  running = true;
  if (runButton) runButton.textContent = "Остановить мониторинг";
  scan();
  timer = setInterval(() => { if (document.visibilityState === "visible") scan(); }, 60000);
}
document.getElementById("scan").addEventListener("click", scan);
if (runButton) runButton.addEventListener("click", () => running ? stop() : start());
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && running) scan(); });
scan();