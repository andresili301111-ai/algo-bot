"use strict";
const DEMO_API_BASE="https://api-demo.bybit.com",RECV_WINDOW="5000";
function toHex(bytes){return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");}
async function sign(secret,message,cryptoImpl=crypto){const encoder=new TextEncoder(),key=await cryptoImpl.subtle.importKey("raw",encoder.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);return toHex(await cryptoImpl.subtle.sign("HMAC",key,encoder.encode(message)));}
function createDemoClient(apiKey,apiSecret,options={}){
 if(typeof apiKey!=="string"||!apiKey.trim()||typeof apiSecret!=="string"||!apiSecret.trim())throw new Error("Введите Demo API Key и Secret.");
 let key=apiKey.trim(),secret=apiSecret;const fetchImpl=options.fetchImpl||fetch,cryptoImpl=options.cryptoImpl||crypto;
 async function get(path,params){if(!key||!secret)throw new Error("Demo-сессия отключена. Введите ключи заново.");const query=new URLSearchParams(Object.entries(params).sort(([a],[b])=>a.localeCompare(b))).toString(),timestamp=String(Date.now()),signature=await sign(secret,timestamp+key+RECV_WINDOW+query,cryptoImpl);const response=await fetchImpl(DEMO_API_BASE+path+"?"+query,{method:"GET",cache:"no-store",headers:{"X-BAPI-API-KEY":key,"X-BAPI-SIGN":signature,"X-BAPI-SIGN-TYPE":"2","X-BAPI-TIMESTAMP":timestamp,"X-BAPI-RECV-WINDOW":RECV_WINDOW}});const payload=await response.json();if(!response.ok)throw new Error("Bybit Demo HTTP "+response.status);if(payload.retCode!==0)throw new Error("Bybit Demo: "+(payload.retMsg||"ошибка API")+" ("+payload.retCode+")");return payload.result;}
 return{async checkConnection(){const result=await get("/v5/account/wallet-balance",{accountType:"UNIFIED",coin:"USDT"}),account=result?.list?.[0];if(!account)throw new Error("Bybit не вернул данные Unified Demo Account.");return{totalEquity:account.totalEquity??"н/д",availableBalance:account.totalAvailableBalance??"н/д"};},disconnect(){key="";secret="";}};
}
if(typeof window!=="undefined")window.createBybitDemoClient=createDemoClient;
if(typeof module!=="undefined")module.exports={createDemoClient,sign,DEMO_API_BASE};