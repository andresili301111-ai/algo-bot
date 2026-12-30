"use strict";
const analyzeCandles = window.analyzeCandles;
const evaluateSignals = window.evaluateSignals;
const loadMarketFrames = window.loadMarketFrames;
const symbols=["BTCUSDT","ETHUSDT"];let running=false,timer=null;
function render(s){document.getElementById("output").textContent=s;}
async function scan(){const lines=[];for(const symbol of symbols){try{const frames=await loadMarketFrames(symbol),a=analyzeCandles(frames.m15),b=analyzeCandles(frames.h1),c=analyzeCandles(frames.h4),signal=evaluateSignals(a,b,c,{tradeFlowAvailable:false,orderBookConfirmed:false});lines.push(symbol+"\n15m: "+(a.valid?"данные OK":a.reason)+"\n1h: "+(b.valid?"данные OK":b.reason)+"\n4h: "+(c.valid?"данные OK":c.reason)+"\nРезультат: "+signal.reason+"\nЦена: "+(a.valid?a.close:"н/д"));}catch(e){lines.push(symbol+"\nОшибка данных: "+e.message);}}render("БРАУЗЕРНЫЙ ДВИЖОК · READ ONLY\n\n"+lines.join("\n\n")+"\n\nОрдера не выставляются. Старый Freqtrade не затронут.");}
function stop(){running=false;if(timer!==null)clearInterval(timer);timer=null;document.getElementById("run").textContent="Запустить мониторинг";}
function start(){if(running)return;running=true;document.getElementById("run").textContent="Остановить мониторинг";scan();timer=setInterval(()=>{if(document.visibilityState==="visible")scan();},60000);}
document.getElementById("scan").addEventListener("click",scan);document.getElementById("run").addEventListener("click",()=>running?stop():start());document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible"&&running)scan();});scan();