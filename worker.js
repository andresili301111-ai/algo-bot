const HTML="<!doctype html><html lang=\"ru\"><meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">\n<title>Торговый бот · Demo</title>\n<style>\nbody{background:#000;color:#fff;font:15px system-ui;max-width:720px;margin:auto;padding:16px}\nbutton{font:inherit;padding:12px;margin:4px 0;border:1px solid #fff;border-radius:6px;background:#fff;color:#000;cursor:pointer}\nbutton:disabled{opacity:.55;cursor:wait}\nbutton.danger{background:#000;color:#fff;border:2px solid #fff;font-weight:700}input,textarea{display:block;box-sizing:border-box;width:100%;margin:6px 0 12px;padding:12px;border:1px solid #555;border-radius:6px;background:#111;color:#fff;font:inherit}textarea#api-secret{-webkit-text-security:disc}label{display:block;color:#ddd}form{margin:14px 0 18px}#credentials-state,#engine-state{min-height:1.4em;color:#fff}\npre{border:1px solid #444;padding:12px;white-space:pre-wrap;word-break:break-word;min-height:120px}\n</style>\n<h1>Торговый бот · Bybit Demo</h1>\n<p id=\"state\">Проверка соединения с торговым движком…</p><p id=\"engine-state\" aria-live=\"polite\">Проверяем API движка…</p>\n<div id=\"panel\">\n  <button type=\"button\" data-act=\"start\">Запустить</button>\n  <button type=\"button\" data-act=\"pause\">Пауза входов</button>\n  <button type=\"button\" data-act=\"panic\" class=\"danger\">Аварийно закрыть всё</button><br>\n  <button type=\"button\" data-view=\"status\">Статус / позиции</button>\n  <button type=\"button\" data-view=\"balance\">Баланс</button>\n  <button type=\"button\" data-view=\"trades?limit=20\">Сделки</button>\n  <button type=\"button\" data-view=\"logs?limit=30\">Журнал</button>\n</div>\n<section aria-labelledby=\"credentials-heading\">\n  <h2 id=\"credentials-heading\">Bybit Demo Futures · USDT Perpetual</h2>\n  <p>Ключи проверяются через Bybit Demo API и сохраняются в зашифрованном хранилище Cloudflare. Набор разрешений ключа не ограничивается. Торговый движок использует только USDT Perpetual Futures.</p>\n  <form id=\"credentials-form\">\n    <label for=\"api-key\">API Key</label>\n    <input id=\"api-key\" name=\"apiKey\" type=\"text\" autocomplete=\"off\" autocapitalize=\"off\" spellcheck=\"false\" required maxlength=\"256\">\n    <label for=\"api-secret\">API Secret (HMAC) или RSA Private Key</label>\n    <textarea id=\"api-secret\" name=\"apiSecret\" autocomplete=\"off\" required maxlength=\"16384\" rows=\"3\" placeholder=\"Системный HMAC Secret или незашифрованный RSA PEM\"></textarea>\n    <button id=\"toggle-secret\" type=\"button\">Показать Secret</button>\n    <button id=\"credentials-submit\" type=\"submit\">Проверить и сохранить ключи</button>\n    <button id=\"remove-credentials\" type=\"button\" class=\"danger\" hidden>Удалить сохранённые ключи</button>\n  </form>\n  <p id=\"credentials-state\" aria-live=\"polite\">Проверка подключения…</p>\n</section>\n<pre id=\"out\">Сайт загружен. Проверяем доступность Freqtrade API…</pre>\n<script>\n\"use strict\";\nconst $ = id => document.getElementById(id);\nconst show = value => { $(\"out\").textContent = typeof value === \"string\" ? value : JSON.stringify(value, null, 2); };\nlet accessToken = \"\";\nlet refreshToken = \"\";\nlet stateRequest = false;\n\nasync function api(path, method = \"GET\", body, retry = true) {\n  const headers = { \"Content-Type\": \"application/json\" };\n  if (accessToken) headers.Authorization = \"Bearer \" + accessToken;\n  let response = await fetch(\"/api/v1/\" + path, {\n    method, headers, body: body === undefined ? undefined : JSON.stringify(body),\n    signal: AbortSignal.timeout(8000)\n  });\n  if (response.status === 401 && retry && refreshToken) {\n    const refreshed = await fetch(\"/api/v1/token/refresh\", {\n      method: \"POST\", headers: { Authorization: \"Bearer \" + refreshToken }\n    });\n    if (refreshed.ok) {\n      const tokens = await refreshed.json();\n      accessToken = tokens.access_token || \"\";\n      return api(path, method, body, false);\n    }\n  }\n  if (!response.ok) {\n    const detail = await response.text();\n    throw new Error(\"HTTP \" + response.status + (detail ? \": \" + detail : \"\"));\n  }\n  if (response.status === 204) return { ok: true };\n  return response.json();\n}\n\nasync function refreshState() {\n  if (stateRequest) return;\n  stateRequest = true;\n  try {\n    const config = await api(\"show_config\");\n    $(\"state\").textContent = \"Связь с движком есть · \" +\n      \"состояние: \" + (config.state || \"неизвестно\") + \" · \" +\n      \"режим: \" + (config.trading_mode || \"неизвестен\") + \" · \" +\n      \"Demo: \" + (config.demo_trading ? \"да\" : \"не подтверждён\");\n  } catch (error) {\n    const message = error.name === \"TimeoutError\" || error.name === \"AbortError\"\n      ? \"Сервер торгового движка не ответил за 8 секунд.\"\n      : error.message;\n    $(\"state\").textContent = \"Торговый движок недоступен\";\n    $(\"engine-state\").textContent = message;\n    show(\"Freqtrade API: \" + message);\n  } finally {\n    stateRequest = false;\n  }\n}\n\nasync function performAction(name) {\n  if (name === \"panic\") {\n    if (!confirm(\"Поставить бота на паузу и отправить команду закрытия всех открытых позиций по рынку?\")) return;\n    let pauseResult, exitResult, pauseError, exitError;\n    try { pauseResult = await api(\"pause\", \"POST\"); } catch (error) { pauseError = error.message; }\n    try { exitResult = await api(\"forceexit\", \"POST\", { tradeid: \"all\", ordertype: \"market\" }); }\n    catch (error) { exitError = error.message; }\n    show({ pause: pauseError || pauseResult, force_exit: exitError || exitResult,\n      reminder: \"Проверьте фактические позиции в Bybit Demo.\" });\n  } else if (name === \"pause\") {\n    show(await api(\"pause\", \"POST\"));\n  } else if (name === \"start\") {\n    show(await api(\"start\", \"POST\"));\n  }\n  await refreshState();\n}\n\nasync function withButton(button, task) {\n  if (button.dataset.busy === \"1\") return;\n  button.dataset.busy = \"1\";\n  button.disabled = true;\n  try { await task(); }\n  catch (error) { show(\"Не удалось выполнить запрос: \" + error.message); }\n  finally {\n    button.disabled = false;\n    delete button.dataset.busy;\n  }\n}\n\ndocument.addEventListener(\"click\", event => {\n  const button = event.target.closest(\"button[data-act],button[data-view]\");\n  if (!button) return;\n  event.preventDefault();\n  withButton(button, async () => {\n    if (button.dataset.act) await performAction(button.dataset.act);\n    else show(await api(button.dataset.view));\n  });\n});\n\nrefreshState();\nsetInterval(refreshState, 15000);\n</script>\n<script src=\"/browser-engine/credentials.js\"></script>\n</html>\n";

const LOGIN_HTML="<!doctype html><html lang=\"ru\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>Вход</title><style>*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#000;color:#fff;font:16px system-ui;padding:20px}.box{width:min(100%,360px)}h1{font-size:24px;font-weight:600}input,button{width:100%;padding:14px;margin-top:12px;font:inherit;border:1px solid #fff;border-radius:6px}input{background:#111;color:#fff}button{background:#fff;color:#000;cursor:pointer}p{min-height:24px;color:#bbb}</style><main class=\"box\"><h1>Вход</h1><form id=\"login\"><label for=\"password\">Пароль доступа</label><input id=\"password\" type=\"password\" autocomplete=\"current-password\" required autofocus><button type=\"submit\">Войти</button><p id=\"error\" role=\"status\"></p></form></main><script>document.getElementById(\"login\").addEventListener(\"submit\",async e=>{e.preventDefault();const b=e.target.querySelector(\"button\"),p=document.getElementById(\"password\"),m=document.getElementById(\"error\");b.disabled=true;m.textContent=\"\";try{const r=await fetch(\"/auth/login\",{method:\"POST\",headers:{\"Content-Type\":\"application/json\"},credentials:\"same-origin\",body:JSON.stringify({password:p.value})});if(!r.ok)throw new Error(\"Неверный пароль\");location.replace(\"/\")}catch(x){m.textContent=x.message;p.select()}finally{b.disabled=false}})</script></html>";
const enc=s=>new TextEncoder().encode(s);
const b64u=b=>btoa(String.fromCharCode(...new Uint8Array(b))).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');
async function mac(secret,data){const k=await crypto.subtle.importKey('raw',enc(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);return new Uint8Array(await crypto.subtle.sign('HMAC',k,enc(data)))}
async function issue(env,exp){const p=b64u(enc(JSON.stringify({exp})));return p+'.'+b64u(await mac(env.APP_SESSION_SECRET,p))}
async function valid(req,env){try{if(!env.APP_SESSION_SECRET)return false;const c=req.headers.get('Cookie')||'';const t=c.split(';').map(x=>x.trim()).find(x=>x.startsWith('site_session='))?.slice(13);if(!t)return false;const [p,s]=t.split('.');if(!p||!s)return false;const w=b64u(await mac(env.APP_SESSION_SECRET,p));if(s.length!==w.length)return false;let d=0;for(let i=0;i<s.length;i++)d|=s.charCodeAt(i)^w.charCodeAt(i);if(d)return false;const q=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(p.replace(/-/g,'+').replace(/_/g,'/')+'==='.slice((p.length+3)%4)),c=>c.charCodeAt(0))));return Number.isInteger(q.exp)&&q.exp>Date.now()/1000}catch{return false}}
function secureResponse(body,status=200,headers={}){return new Response(body,{status,headers:{'cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer','x-frame-options':'DENY','content-security-policy':"default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",...headers}})}
function secureJson(data,status=200,headers={}){return secureResponse(JSON.stringify(data),status,{'content-type':'application/json; charset=utf-8',...headers})}
const bytesFromB64=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const toB64=b=>btoa(String.fromCharCode(...new Uint8Array(b)));
async function credentialKey(env){
 if(!env.CREDENTIALS_ENCRYPTION_KEY)throw new Error("CREDENTIALS_ENCRYPTION_KEY is not configured");
 const raw=bytesFromB64(env.CREDENTIALS_ENCRYPTION_KEY);
 if(![16,24,32].includes(raw.length))throw new Error("CREDENTIALS_ENCRYPTION_KEY must be base64-encoded 16-, 24- or 32-byte AES key");
 return crypto.subtle.importKey("raw",raw,{name:"AES-GCM"},false,["encrypt","decrypt"]);
}
async function encryptCredentials(env,value){
 const iv=crypto.getRandomValues(new Uint8Array(12)),key=await credentialKey(env);
 const ciphertext=await crypto.subtle.encrypt({name:"AES-GCM",iv},key,enc(JSON.stringify(value)));
 return JSON.stringify({v:1,iv:toB64(iv),data:toB64(ciphertext)});
}
async function decryptCredentials(env,value){
 const saved=JSON.parse(value);
 if(saved.v!==1||typeof saved.iv!=="string"||typeof saved.data!=="string")throw new Error("Unsupported credential format");
 const key=await credentialKey(env);
 const plaintext=await crypto.subtle.decrypt({name:"AES-GCM",iv:bytesFromB64(saved.iv)},key,bytesFromB64(saved.data));
 return JSON.parse(new TextDecoder().decode(plaintext));
}
const hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,"0")).join("");
function concatBytes(...arrays){const size=arrays.reduce((n,a)=>n+a.length,0);const out=new Uint8Array(size);let offset=0;for(const a of arrays){out.set(a,offset);offset+=a.length;}return out;}
function derLength(length){if(length<128)return Uint8Array.of(length);const bytes=[];for(let n=length;n>0;n=Math.floor(n/256))bytes.unshift(n&255);return Uint8Array.of(0x80|bytes.length,...bytes);}
function derWrap(tag,content){return concatBytes(Uint8Array.of(tag),derLength(content.length),content);}
async function bybitSignature(apiSecret,payload){
 if(apiSecret.includes("-----BEGIN")){
  const match=apiSecret.match(/-----BEGIN ([A-Z ]+)-----([\s\S]*?)-----END \1-----/);
  if(!match)throw new Error("RSA Private Key PEM имеет неверный формат.");
  const keyBytes=bytesFromB64(match[2].replace(/\s/g,""));
  let pkcs8=keyBytes;
  if(match[1]==="RSA PRIVATE KEY"){
   const algorithm=Uint8Array.of(0x30,0x0d,0x06,0x09,0x2a,0x86,0x48,0x86,0xf7,0x0d,0x01,0x01,0x01,0x05,0x00);
   pkcs8=derWrap(0x30,concatBytes(Uint8Array.of(0x02,0x01,0x00),algorithm,derWrap(0x04,keyBytes)));
  }else if(match[1]!=="PRIVATE KEY")throw new Error("Поддерживается незашифрованный RSA Private Key в PEM-формате.");
  const key=await crypto.subtle.importKey("pkcs8",pkcs8,{name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"},false,["sign"]);
  return toB64(await crypto.subtle.sign("RSASSA-PKCS1-v1_5",key,enc(payload)));
 }
 const key=await crypto.subtle.importKey("raw",enc(apiSecret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 return hex(await crypto.subtle.sign("HMAC",key,enc(payload)));
}
async function bybitDemoServerTime(){
 let response;
 try{response=await fetch("https://api-demo.bybit.com/v5/market/time",{method:"GET",cache:"no-store",redirect:"manual",signal:AbortSignal.timeout(8000)});}
 catch(error){
  if(error&&error.name==="TimeoutError")throw new Error("Bybit Demo не ответил на запрос синхронизации времени за 8 секунд.");
  throw new Error("Не удалось связаться с Bybit Demo для синхронизации времени: "+String(error&&error.message||error));
 }
 if(!response.ok)throw new Error("Bybit Demo time endpoint вернул HTTP "+response.status+".");
 let data;try{data=await response.json()}catch{throw new Error("Bybit Demo вернул некорректный ответ сервера времени.");}
 const serverTime=Number(data&&data.time)||Number(data&&data.result&&data.result.timeNano)/1e6||Number(data&&data.result&&data.result.timeSecond)*1000;
 if(!Number.isFinite(serverTime)||serverTime<=0)throw new Error("Не удалось определить серверное время Bybit Demo.");
 return serverTime;
}
async function bybitDemoRequest(apiKey,apiSecret,path){
 if(!/^\/v5\/[a-z0-9\/-]+$/.test(path))throw new Error("Недопустимый путь Bybit API.");
 const recvWindow="10000";
 for(let attempt=0;attempt<2;attempt++){
  const timestamp=String(Math.trunc(await bybitDemoServerTime()));
  const signature=await bybitSignature(apiSecret,timestamp+apiKey+recvWindow);
  const headers={"X-BAPI-API-KEY":apiKey,"X-BAPI-TIMESTAMP":timestamp,"X-BAPI-RECV-WINDOW":recvWindow,"X-BAPI-SIGN":signature,"X-BAPI-SIGN-TYPE":"2","Accept":"application/json"};
  let response;
  try{response=await fetch("https://api-demo.bybit.com"+path,{method:"GET",cache:"no-store",redirect:"manual",signal:AbortSignal.timeout(10000),headers});}
  catch(error){
   if(error&&error.name==="TimeoutError")throw new Error("Bybit Demo не ответил за 10 секунд. Проверьте доступность API и повторите попытку.");
   throw new Error("Сетевая ошибка при обращении к Bybit Demo: "+String(error&&error.message||error));
  }
  let data;try{data=await response.json()}catch{throw new Error("Bybit Demo вернул HTTP "+response.status+" без корректного JSON-ответа.");}
  if(!response.ok)throw new Error("Bybit Demo вернул HTTP "+response.status+": "+String(data&&data.retMsg||"ошибка HTTP"));
  const code=Number(data&&data.retCode);
  if(code===0)return data.result||{};
  if(code===10002&&attempt===0)continue;
  if(code===10004)throw new Error("Bybit Demo отклонил подпись (10004). Проверьте, что API Key и системный HMAC API Secret скопированы одной парой именно из Demo Trading. Не используйте ключи Testnet или Live.");
  if(code===10003)throw new Error("Bybit Demo не распознал API Key (10003). Создайте ключ именно внутри Demo Trading.");
  if(code===10002)throw new Error("Bybit отклонил временную метку (10002) даже после синхронизации с сервером. Повторите попытку позже.");
  if(code===10005)throw new Error("Bybit отклонил запрос из-за разрешений API (10005). Проверьте разрешения Contract Trade: Order и Position.");
  if(code===10006)throw new Error("Превышен лимит запросов Bybit (10006). Подождите минуту и повторите попытку.");
  if(code===10009)throw new Error("Bybit заблокировал запрос по IP (10009). Проверьте ограничения доступа к API-ключу.");
  if(code===10010)throw new Error("IP-адрес запроса не входит в белый список API-ключа (10010). Для Cloudflare Worker отключите IP whitelist у Demo API-ключа либо используйте подходящую фиксированную исходящую сеть.");
  if(code===10017)throw new Error("Bybit не поддерживает этот API endpoint для текущего аккаунта или среды (10017). Убедитесь, что ключ создан именно в Demo Trading.");
  if(code===10024)throw new Error("Bybit отклонил запрос по требованиям соответствия аккаунта (10024). Проверьте ограничения Demo-аккаунта.");
  throw new Error("Bybit Demo API отклонил запрос (code "+(Number.isFinite(code)?code:"unknown")+"): "+String(data&&data.retMsg||"unknown error"));
 }
 throw new Error("Bybit Demo не принял запрос после повторной синхронизации времени.");
}

function encodeBybitQuery(params){
 return Object.entries(params).filter(([,v])=>v!==undefined&&v!==null&&v!=="")
  .sort(([a],[b])=>a.localeCompare(b))
  .map(([k,v])=>encodeURIComponent(k)+"="+encodeURIComponent(String(v))).join("&");
}
async function bybitDemoPrivateGet(credentials,path,params={}){
 if(!/^\/v5\/(account|position|order)\/[a-z0-9/-]+$/.test(path))throw new Error("Недопустимый приватный endpoint.");
 const query=encodeBybitQuery(params), recvWindow="10000";
 for(let attempt=0;attempt<2;attempt++){
  const timestamp=String(Math.trunc(await bybitDemoServerTime()));
  const signature=await bybitSignature(credentials.apiSecret,timestamp+credentials.apiKey+recvWindow+query);
  const headers={"X-BAPI-API-KEY":credentials.apiKey,"X-BAPI-TIMESTAMP":timestamp,"X-BAPI-RECV-WINDOW":recvWindow,"X-BAPI-SIGN":signature,"X-BAPI-SIGN-TYPE":"2","Accept":"application/json"};
  let response;
  try{response=await fetch("https://api-demo.bybit.com"+path+(query?"?"+query:""),{method:"GET",cache:"no-store",redirect:"manual",signal:AbortSignal.timeout(12000),headers});}
  catch(error){throw new Error(error&&error.name==="TimeoutError"?"Bybit Demo не ответил за 12 секунд.":"Сетевая ошибка Bybit Demo: "+String(error&&error.message||error));}
  let data;try{data=await response.json()}catch{throw new Error("Bybit Demo вернул некорректный JSON (HTTP "+response.status+").");}
  if(!response.ok)throw new Error("Bybit Demo HTTP "+response.status+": "+String(data&&data.retMsg||"ошибка"));
  const code=Number(data&&data.retCode);
  if(code===0)return data.result||{};
  if(code===10002&&attempt===0)continue;
  if(code===10004)throw new Error("Bybit Demo отклонил подпись (10004). Перепроверьте пару API Key/Secret.");
  if(code===10003)throw new Error("API Key не распознан в Bybit Demo (10003).");
  if(code===10005)throw new Error("Недостаточно разрешений API (10005). Нужен доступ к чтению аккаунта и позиций.");
  if(code===10006)throw new Error("Лимит запросов Bybit исчерпан (10006). Подождите и повторите.");
  throw new Error("Bybit Demo API code "+(Number.isFinite(code)?code:"unknown")+": "+String(data&&data.retMsg||"ошибка"));
 }
 throw new Error("Bybit Demo не принял запрос после синхронизации времени.");
}

async function bybitDemoPrivatePost(c,path,body){
 if(!["/v5/account/set-margin-mode","/v5/position/set-leverage","/v5/order/create","/v5/order/cancel","/v5/position/trading-stop"].includes(path))throw new Error("Недопустимый торговый endpoint.");
 const payload=JSON.stringify(body),rw="10000";
 for(let i=0;i<2;i++){
  const ts=String(Math.trunc(await bybitDemoServerTime())),sig=await bybitSignature(c.apiSecret,ts+c.apiKey+rw+payload);
  const headers={"X-BAPI-API-KEY":c.apiKey,"X-BAPI-TIMESTAMP":ts,"X-BAPI-RECV-WINDOW":rw,"X-BAPI-SIGN":sig,"X-BAPI-SIGN-TYPE":"2","Content-Type":"application/json","Accept":"application/json"};
  let res;try{res=await fetch("https://api-demo.bybit.com"+path,{method:"POST",headers,body:payload,cache:"no-store",redirect:"manual",signal:AbortSignal.timeout(12000)});}catch(e){throw new Error("Сетевая ошибка Bybit Demo: "+String(e.message||e));}
  let d;try{d=await res.json();}catch{throw new Error("Некорректный ответ Bybit Demo.");}
  if(!res.ok)throw new Error("Bybit Demo HTTP "+res.status+": "+String(d.retMsg||"ошибка"));
  if(Number(d.retCode)===0)return d.result||{};
  if(Number(d.retCode)===110043&&path==="/v5/position/set-leverage")return d.result||{};
  if(Number(d.retCode)===10002&&i===0)continue;
  throw new Error("Bybit Demo отклонил торговый запрос ("+d.retCode+"): "+String(d.retMsg||"ошибка"));
 }
 throw new Error("Не удалось синхронизировать время Bybit.");
}
async function demoPublicGet(path,params={}){
 const q=encodeBybitQuery(params);let r;
 try{r=await fetch("https://api.bybit.com"+path+(q?"?"+q:""),{cache:"no-store",signal:AbortSignal.timeout(10000)});}catch(e){throw new Error("Публичный Bybit API недоступен: "+String(e.message||e));}
 let d;try{d=await r.json();}catch{throw new Error("Некорректный публичный ответ Bybit.");}
 if(!r.ok||Number(d.retCode)!==0)throw new Error("Публичный Bybit API: "+String(d.retMsg||r.status));
 return d.result||{};
}
function hasWithdrawPermission(permissions){
 if(!permissions||typeof permissions!=="object")return false;
 return Object.entries(permissions).some(([key,value])=>{
  if(/withdraw/i.test(key))return Array.isArray(value)?value.length>0:Boolean(value);
  return Array.isArray(value)&&value.some(scope=>typeof scope==="string"&&/withdraw/i.test(scope));
 });
}
async function getDemoCredentials(env){
 const raw=await env.DEMO_CREDENTIALS.get("bybit-demo");if(!raw)throw new Error("Сначала подключите Bybit Demo API Key.");
 const c=await decryptCredentials(env,raw);
 if(c&&hasWithdrawPermission(c.permissions))throw new Error("API-ключ имеет разрешение Withdraw. Отключите вывод средств в разрешениях ключа.");
 if(!c||c.market!=="linear"||c.product!=="USDT_PERPETUAL"||c.readOnly===true||!Array.isArray(c.permissions&&c.permissions.ContractTrade)||!c.permissions.ContractTrade.includes("Order")||!c.permissions.ContractTrade.includes("Position"))throw new Error("Для торговли нужны разрешения Contract Trade: Order и Position.");
 return c;
}
const DEMO_SYMBOLS=["BTCUSDT","ETHUSDT"],DR={lev:100,risk:.005,day:.02,margin:.5,maxPos:2,maxStop:.003,minStop:.0005,atrMult:1.5,fee:.0006,slip:.0002,funding:.0003,spread:.0005,depth:3,liqBuffer:.2};
async function demoState(env){try{return JSON.parse(await env.DEMO_CREDENTIALS.get("engine-state")||"{}");}catch{return {};}}
async function putDemoState(env,s){await env.DEMO_CREDENTIALS.put("engine-state",JSON.stringify(s));}
function ewm(v,p){if(v.length<p)return NaN;let x=v.slice(0,p).reduce((a,b)=>a+b,0)/p,k=2/(p+1);for(let i=p;i<v.length;i++)x=v[i]*k+x*(1-k);return x;}
function rsiLast(v,p=14){if(v.length<=p)return NaN;let g=0,l=0;for(let i=1;i<=p;i++){let d=v[i]-v[i-1];g+=Math.max(d,0);l+=Math.max(-d,0);}g/=p;l/=p;for(let i=p+1;i<v.length;i++){let d=v[i]-v[i-1];g=(g*(p-1)+Math.max(d,0))/p;l=(l*(p-1)+Math.max(-d,0))/p;}return l===0?(g===0?50:100):100-100/(1+g/l);}
function atrLast(c,p=14){if(c.length<p)return NaN;let t=c.map((x,i)=>i?Math.max(x.high-x.low,Math.abs(x.high-c[i-1].close),Math.abs(x.low-c[i-1].close)):x.high-x.low),v=t.slice(0,p).reduce((a,b)=>a+b,0)/p;for(let i=p;i<t.length;i++)v=(v*(p-1)+t[i])/p;return v;}
function adxLast(c,p=14){let n=c.length;if(n<=2*p)return NaN;let tr=Array(n).fill(0),up=Array(n).fill(0),dn=Array(n).fill(0);for(let i=1;i<n;i++){let a=c[i].high-c[i-1].high,b=c[i-1].low-c[i].low;up[i]=a>b&&a>0?a:0;dn[i]=b>a&&b>0?b:0;tr[i]=Math.max(c[i].high-c[i].low,Math.abs(c[i].high-c[i-1].close),Math.abs(c[i].low-c[i-1].close));}let t=0,u=0,d=0;for(let i=1;i<=p;i++){t+=tr[i];u+=up[i];d+=dn[i];}let dx=[];for(let i=p;i<n;i++){if(i>p){t+=tr[i]-t/p;u+=up[i]-u/p;d+=dn[i]-d/p;}let a=t?100*u/t:0,b=t?100*d/t:0;dx[i]=a+b?100*Math.abs(a-b)/(a+b):0;}let first=2*p-1,v=dx.slice(p,first+1).reduce((a,b)=>a+b,0)/p;for(let i=first+1;i<n;i++)v=(v*(p-1)+dx[i])/p;return v;}
function demoFrame(rows,interval){let dur=Number(interval)*60000,now=Date.now(),c=(rows||[]).map(r=>({time:+r[0],open:+r[1],high:+r[2],low:+r[3],close:+r[4],volume:+r[5]})).filter(x=>[x.time,x.open,x.high,x.low,x.close,x.volume].every(Number.isFinite)&&x.open>0&&x.low>0&&x.close>0&&x.high>=Math.max(x.open,x.close,x.low)&&x.low<=Math.min(x.open,x.close)&&x.volume>=0&&x.time+dur<=now).sort((a,b)=>a.time-b.time);if(c.length<220||now-c[c.length-1].time-dur>dur*2)throw new Error("Недостаточно свежих закрытых свечей "+interval+"m.");let v=c.map(x=>x.close),i=c.length-1,x=c[i],pr=c.slice(i-20,i),range=x.high-x.low,atr=atrLast(c),ema20=ewm(v,20),ema50=ewm(v,50),ema200=ewm(v,200),rsi=rsiLast(v),adx=adxLast(c),avg=c.slice(i-19,i+1).reduce((s,z)=>s+z.volume,0)/20;if(![atr,ema20,ema50,ema200,rsi,adx,avg].every(Number.isFinite)||avg<=0||range<=0)throw new Error("Индикаторы некорректны.");return {time:x.time,close:x.close,volume:x.volume,atr,atrPct:atr/x.close,ema20,ema50,ema200,rsi,adx,volumeRatio:x.volume/avg,priorHigh:Math.max(...pr.map(z=>z.high)),priorLow:Math.min(...pr.map(z=>z.low)),closeLocation:(x.close-x.low)/range,bodyRatio:Math.abs(x.close-x.open)/range,roc3:x.close/v[i-3]-1};}
async function demoMarket(symbol){
 let [a,b,c,book,trades]=await Promise.all([demoPublicGet("/v5/market/kline",{category:"linear",symbol,interval:"15",limit:250}),demoPublicGet("/v5/market/kline",{category:"linear",symbol,interval:"60",limit:250}),demoPublicGet("/v5/market/kline",{category:"linear",symbol,interval:"240",limit:250}),demoPublicGet("/v5/market/orderbook",{category:"linear",symbol,limit:50}),demoPublicGet("/v5/market/recent-trade",{category:"linear",symbol,limit:100})]);
 let m=demoFrame(a.list,"15"),h=demoFrame(b.list,"60"),f=demoFrame(c.list,"240"),now=Date.now(),bids=(book.b||[]).map(x=>[+x[0],+x[1]]).filter(x=>x.every(Number.isFinite)&&x[0]>0&&x[1]>0).sort((x,y)=>y[0]-x[0]).slice(0,10),asks=(book.a||[]).map(x=>[+x[0],+x[1]]).filter(x=>x.every(Number.isFinite)&&x[0]>0&&x[1]>0).sort((x,y)=>x[0]-y[0]).slice(0,10),ts=+book.ts;
 if(!bids.length||!asks.length||bids[0][0]>=asks[0][0]||!Number.isFinite(ts)||now-ts>15000||ts-now>5000)throw new Error("Стакан некорректен или устарел.");
 let tr=(trades.list||[]).map(t=>({p:+t.price,s:+t.size,side:t.side,time:+t.time})).filter(t=>t.p>0&&t.s>0&&Number.isFinite(t.time)&&now-t.time<=60000&&t.time<=now+5000&&(t.side==="Buy"||t.side==="Sell"));if(!tr.length)throw new Error("Нет свежих публичных сделок.");
 let bd=bids.reduce((s,x)=>s+x[0]*x[1],0),ad=asks.reduce((s,x)=>s+x[0]*x[1],0),buy=tr.filter(x=>x.side==="Buy").reduce((s,x)=>s+x.p*x.s,0),sell=tr.filter(x=>x.side==="Sell").reduce((s,x)=>s+x.p*x.s,0),micro={bid:bids[0][0],ask:asks[0][0],spread:(asks[0][0]-bids[0][0])/((asks[0][0]+bids[0][0])/2),bidDepth:bd,askDepth:ad,imbalance:(bd-ad)/(bd+ad),buyRatio:buy/(buy+sell)};
 if(!Number.isFinite(micro.imbalance)||!Number.isFinite(micro.buyRatio)||micro.spread>DR.spread)throw new Error("Спред/стакан не прошли риск-фильтр 0,05%.");
 let all=[m,h,f],quality=m.adx>=22&&m.volume>0&&m.volumeRatio>=1.2&&m.atrPct>=.0005&&m.atrPct<=.008&&m.bodyRatio>=.3,lt=all.every(x=>x.ema20>x.ema50&&x.ema50>x.ema200),st=all.every(x=>x.ema20<x.ema50&&x.ema50<x.ema200),lb=m.close>m.priorHigh+.1*m.atr&&m.closeLocation>=.7&&m.close-m.priorHigh<=1.5*m.atr,sb=m.close<m.priorLow-.1*m.atr&&m.closeLocation<=.3&&m.priorLow-m.close<=1.5*m.atr;
 return {m,book:{bids,asks},micro,long:quality&&lt&&m.roc3>.001&&m.rsi>=52&&m.rsi<=72&&lb&&micro.buyRatio>=.55&&micro.imbalance>=.05,short:quality&&st&&m.roc3<-.001&&m.rsi>=28&&m.rsi<=48&&sb&&micro.buyRatio<=.45&&micro.imbalance<=-.05};
}
async function demoSnapshot(c){
 const wallet=await bybitDemoPrivateGet(c,"/v5/account/wallet-balance",{accountType:"UNIFIED",coin:"USDT"});
 let cursor="",positions=[],page=0;
 do{
  const params={category:"linear",settleCoin:"USDT",limit:200};if(cursor)params.cursor=cursor;
  const result=await bybitDemoPrivateGet(c,"/v5/position/list",params);
  positions.push(...(result.list||[]).filter(x=>Number(x.size)>0));
  cursor=result.nextPageCursor||"";page++;
 }while(cursor&&page<10);
 if(cursor)throw new Error("Не удалось полностью прочитать все открытые USDT-позиции. Новые входы заблокированы.");
 const a=(wallet.list||[])[0]||{},equity=Number(a.totalEquity),available=Number(a.totalAvailableBalance);
 if(!Number.isFinite(equity)||equity<=0||!Number.isFinite(available)||available<0)throw new Error("Некорректный USDT equity/available balance.");
 return {equity,available,positions};
}
async function demoDayPnl(c,positions){
 let d=new Date(),start=Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate()),cursor="",real=0;
 for(let page=0;page<20;page++){
  let params={category:"linear",startTime:start,endTime:Date.now(),limit:100};if(cursor)params.cursor=cursor;
  let x=await bybitDemoPrivateGet(c,"/v5/position/closed-pnl",params);
  for(let p of (x.list||[])){let v=Number(p.closedPnl);if(!Number.isFinite(v))throw new Error("Не удалось проверить дневной PnL.");real+=v;}
  cursor=x.nextPageCursor||"";if(!cursor)break;
 }
 if(cursor)throw new Error("Слишком много закрытых сделок для полной проверки дневного PnL. Входы заблокированы.");
 const unrealised=positions.reduce((sum,p)=>{
  const value=Number(p.unrealisedPnl);
  if(!Number.isFinite(value))throw new Error("Не удалось проверить нереализованный PnL открытой позиции. Новые входы остановлены.");
  return sum+value;
 },0);
 return real+unrealised;
}
async function demoClosedLoss(c,symbol,since){
 let cursor="",page=0,loss=false;
 const startTime=Math.max(Number(since)||0,Date.now()-86400000);
 do{
  const params={category:"linear",symbol,startTime,endTime:Date.now(),limit:100};
  if(cursor)params.cursor=cursor;
  const result=await bybitDemoPrivateGet(c,"/v5/position/closed-pnl",params);
  for(const item of result.list||[]){
   const pnl=Number(item.closedPnl);
   if(!Number.isFinite(pnl))throw new Error("Bybit вернул некорректный PnL закрытой позиции.");
   if(pnl<0)loss=true;
  }
  cursor=result.nextPageCursor||"";
  page++;
 }while(cursor&&page<10);
 if(cursor)throw new Error("Не удалось полностью проверить историю закрытий за 24 часа.");
 return loss;
}
async function verifyDemoOneWay(c,symbol){
 const r=await bybitDemoPrivateGet(c,"/v5/position/list",{category:"linear",symbol});
 const rows=r.list||[];
 if(!rows.length||rows.some(p=>Number(p.positionIdx)!==0))throw new Error(symbol+": One-Way Mode не подтверждён по positionIdx. Вход заблокирован.");
 return true;
}
async function demoPreflight(c){
 let info=await bybitDemoPrivateGet(c,"/v5/account/info",{}),mode=info.marginMode||info.margin_mode;
 if(mode!=="ISOLATED_MARGIN"){
  try{await bybitDemoPrivatePost(c,"/v5/account/set-margin-mode",{setMarginMode:"ISOLATED_MARGIN"});}catch(e){throw new Error("Bybit не разрешил включить Isolated Margin: "+String(e.message||e));}
  info=await bybitDemoPrivateGet(c,"/v5/account/info",{});mode=info.marginMode||info.margin_mode;
 }
 if(mode!=="ISOLATED_MARGIN")throw new Error("Bybit не подтвердил режим Isolated Margin. Запуск заблокирован.");
 let s=await demoSnapshot(c);if(s.positions.some(p=>Number(p.positionIdx)!==0))throw new Error("Обнаружен Hedge Mode. Нужен One-Way Mode (positionIdx=0).");
 if(s.positions.length>=DR.maxPos)throw new Error("Запуск заблокирован: уже открыты две позиции.");
 const dayPnl=await demoDayPnl(c,s.positions);if(dayPnl<=-s.equity*DR.day)throw new Error("Достигнут дневной лимит убытка 2%. Запуск заблокирован до следующего UTC-дня.");
 const allocated=s.positions.reduce((v,p)=>v+(Number(p.positionIM)>0?Number(p.positionIM):Number(p.positionValue)/DR.lev),0);
 if(allocated>s.equity*DR.margin)throw new Error("Текущая маржа уже превышает лимит 50% equity.");
 for(let symbol of DEMO_SYMBOLS){await verifyDemoOneWay(c,symbol);let z=await demoPublicGet("/v5/market/instruments-info",{category:"linear",symbol}),it=(z.list||[])[0];if(!it||Number(it.leverageFilter&&it.leverageFilter.maxLeverage)<100)throw new Error(symbol+": плечо 100x недоступно.");await bybitDemoPrivatePost(c,"/v5/position/set-leverage",{category:"linear",symbol,buyLeverage:"100",sellLeverage:"100"});}
 return {equity:s.equity,available:s.available,openPositions:s.positions.length,dayPnl,allocatedMargin:allocated};
}
async function ensureDemoStop(c,env,symbol,side,stopLoss,orderLinkId){
 let position=null;
 for(let i=0;i<5;i++){
  const r=await bybitDemoPrivateGet(c,"/v5/position/list",{category:"linear",symbol});
  position=(r.list||[]).find(p=>Number(p.size)>0&&Number(p.positionIdx)===0)||null;
  if(position)break;
  await new Promise(resolve=>setTimeout(resolve,600));
 }
 if(!position){
  const r=await bybitDemoPrivateGet(c,"/v5/order/realtime",{category:"linear",orderLinkId});
  const order=(r.list||[])[0];
  const state=await demoState(env);state.running=false;state.pausedAt=new Date().toISOString();await putDemoState(env,state);
  if(order&&["New","PartiallyFilled","Untriggered"].includes(order.orderStatus)){
   await bybitDemoPrivatePost(c,"/v5/order/cancel",{category:"linear",symbol,orderLinkId});
   throw new Error("Ордер не исполнился сразу; он отменён, движок остановлен.");
  }
  if(order&&order.orderStatus==="Filled")throw new Error("Bybit подтвердил исполнение, но позиция пока не появилась в API. Stop Loss был отправлен вместе с ордером; движок остановлен, проверьте позицию в Demo.");
  throw new Error("Не удалось подтвердить позицию после ордера. Движок остановлен.");
 }
 const stopMatches=value=>Number.isFinite(Number(value))&&Math.abs(Number(value)-Number(stopLoss))<=Math.max(1e-8,Math.abs(Number(stopLoss))*1e-8);
 if(!Number.isFinite(Number(position.leverage))||Math.abs(Number(position.leverage)-DR.lev)>1e-9){
  const state=await demoState(env);state.running=false;state.pausedAt=new Date().toISOString();await putDemoState(env,state);
  try{await bybitDemoPrivatePost(c,"/v5/order/create",{category:"linear",symbol,side:side==="long"?"Sell":"Buy",orderType:"Market",qty:String(position.size),positionIdx:0,reduceOnly:true,orderLinkId:("lv"+symbol+Date.now().toString(36)).slice(0,36)});throw new Error("Биржа не подтвердила плечо 100x. Отправлено reduce-only закрытие; движок остановлен.");}
  catch(e){if(String(e.message||e).includes("Отправлено reduce-only"))throw e;throw new Error("КРИТИЧЕСКИ: плечо позиции не равно 100x, а reduce-only закрытие отклонено: "+String(e.message||e));}
 }
 if(stopMatches(position.stopLoss))return position;
 try{
  await bybitDemoPrivatePost(c,"/v5/position/trading-stop",{category:"linear",symbol,positionIdx:0,tpslMode:"Full",stopLoss,slTriggerBy:"MarkPrice"});
  const verify=await bybitDemoPrivateGet(c,"/v5/position/list",{category:"linear",symbol});
  const p=(verify.list||[]).find(x=>Number(x.size)>0&&Number(x.positionIdx)===0);
  if(p&&stopMatches(p.stopLoss))return p;
 }catch(e){}
 const state=await demoState(env);state.running=false;state.pausedAt=new Date().toISOString();await putDemoState(env,state);
 try{
  await bybitDemoPrivatePost(c,"/v5/order/create",{category:"linear",symbol,side:side==="long"?"Sell":"Buy",orderType:"Market",qty:String(position.size),positionIdx:0,reduceOnly:true,orderLinkId:("ac"+symbol+Date.now().toString(36)).slice(0,36)});
  throw new Error("Биржа не подтвердила Stop Loss. Отправлен reduce-only рыночный ордер для закрытия позиции; движок остановлен.");
 }catch(e){if(String(e.message||e).includes("Отправлен reduce-only"))throw e;throw new Error("КРИТИЧЕСКИ: Stop Loss не удалось подтвердить, а reduce-only закрытие отклонено: "+String(e.message||e)+". Движок остановлен.");}
}

async function recordDemoBotPosition(env,position,symbol,side,orderLinkId,stopLoss,stake){
 const state=await demoState(env);state.botPositions=state.botPositions||{};
 state.botPositions[symbol]={side,orderLinkId,stopLoss,stake:Number(stake)||0,size:Number(position.size)||0,createdTime:Number(position.createdTime)||Date.now()};
 await putDemoState(env,state);
}
async function demoExitFrame(symbol){
 const r=await demoPublicGet("/v5/market/kline",{category:"linear",symbol,interval:"15",limit:250});
 return demoFrame(r.list,"15");
}
async function closeDemoPosition(c,env,position,reason){
 const symbol=position.symbol,size=Number(position.size),idx=Number(position.positionIdx),side=position.side;
 if(!DEMO_SYMBOLS.includes(symbol)||!Number.isFinite(size)||size<=0||!Number.isInteger(idx)||!["Buy","Sell"].includes(side))throw new Error("Невозможно безопасно сформировать reduce-only закрытие.");
 const reasonCode=reason==="net_take_profit_after_costs"?"T":reason==="strategy_reversal"?"S":reason==="daily_loss_limit"?"D":reason==="risk_budget"?"R":"X";
 const created=Number(position.createdTime)||0,bucket=Math.floor(Date.now()/60000).toString(36);
 const link=("cl"+symbol+reasonCode+created.toString(36)+bucket).slice(0,36);
 if(reason==="daily_loss_limit"||reason==="risk_budget"||reason==="safety_exit"){
  const halt=await demoState(env);halt.running=false;halt.pausedAt=new Date().toISOString();await putDemoState(env,halt);
 }
 const previous=await bybitDemoPrivateGet(c,"/v5/order/realtime",{category:"linear",orderLinkId:link});
 const old=(previous.list||[])[0];
 if(old&&["New","PartiallyFilled","Untriggered"].includes(old.orderStatus))return {symbol,status:"close_pending",orderId:old.orderId,reason};
 const before=size;
 if(!old){
  const body={category:"linear",symbol,side:side==="Buy"?"Sell":"Buy",orderType:"Market",qty:String(position.size),positionIdx:idx,reduceOnly:true,orderLinkId:link,slippageToleranceType:"Percent",slippageTolerance:"0.02"};
  try{await bybitDemoPrivatePost(c,"/v5/order/create",body);}
  catch(e){
   const check=await bybitDemoPrivateGet(c,"/v5/order/realtime",{category:"linear",orderLinkId:link}).catch(()=>({list:[]}));
   if(!(check.list||[]).length){const halt=await demoState(env);halt.running=false;halt.pausedAt=new Date().toISOString();await putDemoState(env,halt);throw e;}
  }
 }
 let remaining=before;
 for(let i=0;i<5;i++){
  const result=await bybitDemoPrivateGet(c,"/v5/position/list",{category:"linear",symbol});
  const current=(result.list||[]).find(p=>Number(p.positionIdx)===idx);
  remaining=current?Number(current.size)||0:0;
  if(remaining<=0||remaining<before-1e-12)break;
  await new Promise(resolve=>setTimeout(resolve,500));
 }
 const state=await demoState(env);
 if(remaining>0&&remaining<before){state.botPositions=state.botPositions||{};const owner=state.botPositions[symbol];if(owner){owner.size=remaining;owner.stake=(Number(owner.stake)||0)*(remaining/before);}}
 if(remaining<=0){
  state.botPositions=state.botPositions||{};delete state.botPositions[symbol];
  state.cooldowns=state.cooldowns||{};state.cooldowns[symbol]=Date.now();
 }else if(reason==="daily_loss_limit"||reason==="risk_budget"||reason==="safety_exit"){
  state.running=false;state.pausedAt=new Date().toISOString();
 }
 if(reason==="daily_loss_limit"||reason==="risk_budget"||reason==="safety_exit"){
  state.running=false;state.pausedAt=new Date().toISOString();
 }
 await putDemoState(env,state);
 return {symbol,status:remaining<=0?"closed":remaining<before?"partially_closed":"close_pending",remaining,reason,orderLinkId:link};
}
async function manageDemoPositions(c,env){
 let state=await demoState(env),owned=state.botPositions||{},symbols=Object.keys(owned),actions=[],snapshot;
 try{snapshot=await demoSnapshot(c);}
 catch(error){state.running=false;state.pausedAt=new Date().toISOString();state.pauseReason="account_snapshot_failed: "+String(error.message||error);await putDemoState(env,state);throw new Error("Данные аккаунта недоступны: торговля остановлена. Биржевые Stop Loss остаются активными. "+String(error.message||error));}
 let dayPnl;
 try{dayPnl=await demoDayPnl(c,snapshot.positions);}
 catch(error){
  state.running=false;state.pausedAt=new Date().toISOString();state.pauseReason="daily_pnl_unavailable: "+String(error.message||error);await putDemoState(env,state);
  for(const p of snapshot.positions.filter(p=>owned[p.symbol]))actions.push({...await closeDemoPosition(c,env,p,"safety_exit"),safetyReason:"daily_pnl_unavailable",detail:String(error.message||error)});
  return actions;
 }
 const openBySymbol=new Map(snapshot.positions.map(p=>[p.symbol,p]));
 state.cooldowns=state.cooldowns||{};state.stopLossEvents=Array.isArray(state.stopLossEvents)?state.stopLossEvents.filter(ts=>Number(ts)>Date.now()-86400000):[];
 for(const symbol of symbols)if(!openBySymbol.has(symbol)){
  const owner=owned[symbol];
  let losingClose=false;
  try{losingClose=await demoClosedLoss(c,symbol,owner&&owner.createdTime);}
  catch(error){
   state.running=false;state.pausedAt=new Date().toISOString();state.pauseReason="closed_pnl_verification_failed: "+String(error.message||error);
   await putDemoState(env,state);
   throw new Error("Не удалось определить результат закрытой позиции; торговля остановлена. "+String(error.message||error));
  }
  delete owned[symbol];state.cooldowns[symbol]=Date.now();
  if(losingClose)state.stopLossEvents.push(Date.now());
 }
 if(state.stopLossEvents.length>=3){state.globalCooldownUntil=Date.now()+43200000;state.running=false;state.pausedAt=new Date().toISOString();state.pauseReason="loss_guard_12h";}
 state.botPositions=owned;
 if(dayPnl<=-snapshot.equity*DR.day){
  state.running=false;state.pausedAt=new Date().toISOString();state.pauseReason="daily_loss_limit";await putDemoState(env,state);
  for(const p of snapshot.positions.filter(p=>owned[p.symbol]))actions.push(await closeDemoPosition(c,env,p,"daily_loss_limit"));
  return actions;
 }
 await putDemoState(env,state);
 const positions=snapshot.positions.filter(p=>owned[p.symbol]);
 for(const p of positions){
  const owner=owned[p.symbol],expected=owner.side==="long"?"Buy":"Sell",actualSize=Number(p.size),storedSize=Number(owner.size);
  if(p.side!==expected||(owner.createdTime&&p.createdTime&&Math.abs(Number(p.createdTime)-Number(owner.createdTime))>5000)||(storedSize>0&&Math.abs(actualSize-storedSize)>Math.max(1e-8,storedSize*0.01))){
   const fresh=await demoState(env);fresh.running=false;fresh.pausedAt=new Date().toISOString();fresh.botPositions=fresh.botPositions||{};delete fresh.botPositions[p.symbol];fresh.cooldowns=fresh.cooldowns||{};fresh.cooldowns[p.symbol]=Date.now();await putDemoState(env,fresh);
   actions.push({symbol:p.symbol,status:"ownership_mismatch",reason:"manual_or_replaced_position"});
   continue;
  }
  if(Number(p.positionIdx)!==0||Math.abs(Number(p.leverage)-DR.lev)>1e-9||!(Number(p.stopLoss)>0)){
   actions.push({...await closeDemoPosition(c,env,p,"safety_exit"),safetyReason:"position_leverage_or_stop_or_mode_check_failed",positionIdx:p.positionIdx,leverage:p.leverage,stopLoss:p.stopLoss});
   continue;
  }
  const entry=Number(p.avgPrice),markFromPosition=Number(p.markPrice),stake=Number(owner.stake)>0?Number(owner.stake):(Number(p.positionIM)>0?Number(p.positionIM):Number(p.positionValue)/DR.lev);
  if(!Number.isFinite(entry)||entry<=0||!Number.isFinite(markFromPosition)||markFromPosition<=0||!Number.isFinite(stake)||stake<=0){
   actions.push({...await closeDemoPosition(c,env,p,"safety_exit"),safetyReason:"invalid_position_price_or_margin",entry:p.avgPrice,mark:p.markPrice,positionIM:p.positionIM,positionValue:p.positionValue});
   continue;
  }
  let ticker={};
  try{const r=await demoPublicGet("/v5/market/tickers",{category:"linear",symbol:p.symbol});ticker=(r.list||[])[0]||{};}catch{}
  const mark=Number(ticker.markPrice)>0?Number(ticker.markPrice):markFromPosition;
  const fr=Number(ticker.fundingRate),funding=Number.isFinite(fr)?Math.max(DR.funding,Math.abs(fr)):DR.funding;
  const periods=Math.max(1,(Date.now()-(Number(p.createdTime)||Date.now()))/28800000),notional=stake*DR.lev,exitNotional=notional*mark/entry,direction=p.side==="Buy"?1:-1;
  const gross=direction*(mark-entry)/entry*notional,entryCost=notional*(DR.fee+DR.slip),exitCost=exitNotional*(DR.fee+DR.slip),fundingCost=notional*funding*periods,net=gross-entryCost-exitCost-fundingCost;
  const target=snapshot.equity*0.001,costRate=2*(DR.fee+DR.slip)+funding*periods,move=costRate+target/notional,targetPrice=entry*(p.side==="Buy"?1+move:1-move);
  if(net<=-snapshot.equity*DR.risk){actions.push(await closeDemoPosition(c,env,p,"risk_budget"));continue;}
  if(net>=target&&((p.side==="Buy"&&mark>=targetPrice)||(p.side==="Sell"&&mark<=targetPrice))){actions.push(await closeDemoPosition(c,env,p,"net_take_profit_after_costs"));continue;}
  try{
   const frame=await demoExitFrame(p.symbol);
   const reversed=p.side==="Buy"?(frame.ema20<frame.ema50||frame.rsi<45):(frame.ema20>frame.ema50||frame.rsi>55);
   if(reversed)actions.push(await closeDemoPosition(c,env,p,"strategy_reversal"));
  }catch(error){}
 }
 return actions;
}
async function demoExecute(c,env,b){
 if(!DEMO_SYMBOLS.includes(b.symbol)||!["long","short"].includes(b.side)||!Number.isFinite(Number(b.candleStart)))throw new Error("Некорректный сигнал.");
 let state=await demoState(env);if(!state.running)throw new Error("Торговый движок остановлен.");if(Date.now()-(Number(state.lastHeartbeat)||0)>120000){state.running=false;await putDemoState(env,state);throw new Error("Heartbeat Safari просрочен: новые входы остановлены.");}
 try{await manageDemoPositions(c,env);}catch(error){
  state=await demoState(env);state.running=false;state.pausedAt=new Date().toISOString();state.pauseReason="entry_management_failed: "+String(error.message||error);await putDemoState(env,state);
  throw new Error("Управление позициями завершилось ошибкой; торговля остановлена. "+String(error.message||error));
 }
 state=await demoState(env);if(!state.running)throw new Error("Риск-менеджер остановил новые входы: "+String(state.pauseReason||"проверка риска не пройдена"));
 if(Number(state.globalCooldownUntil)>Date.now())throw new Error("Stoploss Guard: три незапланированных закрытия за 24 часа. Торговля приостановлена на 12 часов.");
 const cooldown=Number(state.cooldowns&&state.cooldowns[b.symbol]||0);if(cooldown&&Date.now()-cooldown<1800000)throw new Error("После закрытия позиции действует защитная пауза 30 минут.");
 let accountInfo=await bybitDemoPrivateGet(c,"/v5/account/info",{});if((accountInfo.marginMode||accountInfo.margin_mode)!=="ISOLATED_MARGIN")throw new Error("Режим Isolated Margin изменён. Новые входы заблокированы.");
 await verifyDemoOneWay(c,b.symbol);
 let m=await demoMarket(b.symbol);if(m.m.time!==Number(b.candleStart)||!(b.side==="long"?m.long:m.short))throw new Error("Серверная перепроверка не подтвердила актуальный сигнал.");
 let s=await demoSnapshot(c),day=await demoDayPnl(c,s.positions);if(day<=-s.equity*DR.day){state=await demoState(env);state.running=false;state.pausedAt=new Date().toISOString();state.pauseReason="daily_loss_limit";await putDemoState(env,state);throw new Error("Достигнут дневной лимит убытка 2%. Новые входы остановлены.");}
 if(s.positions.length>=DR.maxPos)throw new Error("Уже открыты две позиции.");if(s.positions.some(p=>p.symbol===b.symbol))throw new Error("По инструменту уже есть позиция.");if(s.positions.some(p=>Number(p.positionIdx)!==0))throw new Error("Обнаружен Hedge Mode.");
 let entryPrice=b.side==="long"?m.micro.ask:m.micro.bid;
 let allocated=s.positions.reduce((v,p)=>v+(Number(p.positionIM)>0?Number(p.positionIM):Number(p.positionValue)/100),0),budget=Math.max(0,s.equity*DR.margin-allocated),rawStop=m.m.atr*DR.atrMult/entryPrice;if(rawStop<DR.minStop||rawStop>DR.maxStop)throw new Error("ATR-stop distance вне 0,05–0,30%.");
 let t=await demoPublicGet("/v5/market/tickers",{category:"linear",symbol:b.symbol}),fr=Number((t.list||[])[0]&&(t.list||[])[0].fundingRate),funding=Number.isFinite(fr)?Math.max(DR.funding,Math.abs(fr)):DR.funding,lossFrac=100*(DR.maxStop+2*(DR.fee+DR.slip)+funding),stake=Math.min(s.equity*DR.risk/lossFrac,budget,s.available);if(!Number.isFinite(stake)||stake<=0)throw new Error("Недостаточно маржинального бюджета.");
 let notional=stake*100,tiers=await demoPublicGet("/v5/market/risk-limit",{category:"linear",symbol:b.symbol}),tier=(tiers.list||[]).map(x=>({max:+x.riskLimitValue,lev:+x.maxLeverage,mmr:(x.maintenanceMarginRate!==undefined?Number(x.maintenanceMarginRate):Number(x.maintenanceMargin)/100)})).filter(x=>Number.isFinite(x.max)&&Number.isFinite(x.lev)&&Number.isFinite(x.mmr)&&x.lev>=100&&x.mmr>=0&&x.mmr<.01).sort((a,b)=>a.max-b.max).find(x=>notional<=x.max);if(!tier)throw new Error("Нет подтверждённого risk tier с MMR и плечом 100x.");
 if(m.micro.bidDepth<notional*3||m.micro.askDepth<notional*3)throw new Error("Глубина стакана меньше 3x размера ордера.");
 let entry=entryPrice,dist=Math.min(m.m.atr*1.5,entry*.003),stop=b.side==="long"?entry-dist:entry+dist,liqMove=.01-tier.mmr;if(liqMove<=0)throw new Error("MMR несовместим с плечом 100x.");let liq=b.side==="long"?entry*(1-liqMove):entry*(1+liqMove),safe=b.side==="long"?liq+(entry-liq)*.2:liq-(liq-entry)*.2;if((b.side==="long"&&stop<=safe)||(b.side==="short"&&stop>=safe))throw new Error("Stop нарушает буфер ликвидации.");
 let loss=notional*(dist/entry+2*(DR.fee+DR.slip)+funding);if(loss>s.equity*DR.risk*1.05)throw new Error("Расчётный убыток выше 0,5% equity.");
 let ins=await demoPublicGet("/v5/market/instruments-info",{category:"linear",symbol:b.symbol}),it=(ins.list||[])[0],lot=it&&it.lotSizeFilter,pf=it&&it.priceFilter;if(!lot||!pf)throw new Error("Bybit не вернул lot/tick filters.");
 let step=Number(lot.qtyStep),qtyN=Math.floor((notional/entry)/step)*step,qty=qtyN.toFixed(Math.min(12,(String(lot.qtyStep).split(".")[1]||"").length));if(qtyN<Number(lot.minOrderQty)||qtyN*entry<Number(lot.minNotionalValue||0))throw new Error("Объём ниже минимального ордера Bybit.");
 if(Number(lot.maxMktOrderQty)>0&&qtyN>Number(lot.maxMktOrderQty))throw new Error("Расчётный объём превышает максимальный Market Order Qty Bybit.");
 let tick=Number(pf.tickSize),stopN=(b.side==="long"?Math.floor(stop/tick):Math.ceil(stop/tick))*tick,stopLoss=stopN.toFixed(Math.min(12,(String(pf.tickSize).split(".")[1]||"").length)),link=("ab"+b.symbol+(b.side==="long"?"L":"S")+Number(b.candleStart).toString(36)).slice(0,36);
 let old=await bybitDemoPrivateGet(c,"/v5/order/realtime",{category:"linear",orderLinkId:link});if((old.list||[]).length){const protectedPosition=await ensureDemoStop(c,env,b.symbol,b.side,stopLoss,link);try{await recordDemoBotPosition(env,protectedPosition,b.symbol,b.side,link,stopLoss,Number(protectedPosition.positionIM)>0?Number(protectedPosition.positionIM):Number(protectedPosition.positionValue)/DR.lev);}catch(error){await closeDemoPosition(c,env,protectedPosition,"safety_exit");throw new Error("Не удалось сохранить состояние позиции; отправлено безопасное закрытие.");}return {ok:true,duplicate:true,order:(old.list||[])[0].orderId,orderLinkId:link,stopLossVerified:true};}
 state=await demoState(env);
 if(!state.running||Date.now()-(Number(state.lastHeartbeat)||0)>120000){
  state.running=false;state.pausedAt=new Date().toISOString();state.pauseReason="execution_gate_closed_before_order";await putDemoState(env,state);
  throw new Error("Торговля была остановлена до отправки ордера. Новый вход отменён.");
 }
 let orderBody={category:"linear",symbol:b.symbol,side:b.side==="long"?"Buy":"Sell",orderType:"Market",qty,positionIdx:0,orderLinkId:link,tpslMode:"Full",stopLoss,slTriggerBy:"MarkPrice",slippageToleranceType:"Percent",slippageTolerance:"0.02"};
 let order;try{order=await bybitDemoPrivatePost(c,"/v5/order/create",orderBody);}catch(e){let check=await bybitDemoPrivateGet(c,"/v5/order/realtime",{category:"linear",orderLinkId:link}).catch(()=>({list:[]}));if((check.list||[]).length){const protectedPosition=await ensureDemoStop(c,env,b.symbol,b.side,stopLoss,link);try{await recordDemoBotPosition(env,protectedPosition,b.symbol,b.side,link,stopLoss,Number(protectedPosition.positionIM)>0?Number(protectedPosition.positionIM):Number(protectedPosition.positionValue)/DR.lev);}catch(error){await closeDemoPosition(c,env,protectedPosition,"safety_exit");throw new Error("Не удалось сохранить состояние позиции; отправлено безопасное закрытие.");}return {ok:true,recovered:true,order:(check.list||[])[0].orderId,orderLinkId:link,stopLossVerified:true};}throw e;}
 const protectedPosition=await ensureDemoStop(c,env,b.symbol,b.side,stopLoss,link);
 try{await recordDemoBotPosition(env,protectedPosition,b.symbol,b.side,link,stopLoss,stake);}catch(error){await closeDemoPosition(c,env,protectedPosition,"safety_exit");throw new Error("Не удалось сохранить состояние позиции; отправлено безопасное закрытие.");}
 return {ok:true,environment:"BYBIT_DEMO",symbol:b.symbol,side:b.side,orderId:order.orderId,orderLinkId:link,qty,leverage:100,margin:stake,notional,stopLoss,stopLossVerified:true,estimatedStopLoss:loss,dayPnl:day};
}
async function demoTradingRoute(req,env,url){
 if(!await valid(req,env))return secureJson({error:"Authentication required"},401);
 if(req.method!=="GET"&&req.headers.get("Origin")!==url.origin)return secureJson({error:"Same-origin request required"},403);
 try{
  if(url.pathname==="/demo/status"&&req.method==="GET"){let s=await demoState(env);return secureJson({ok:true,environment:"BYBIT_DEMO",running:s.running===true,lastHeartbeat:s.lastHeartbeat||null,startedAt:s.startedAt||null,globalCooldownUntil:s.globalCooldownUntil||null});}
  if(req.method!=="POST")return secureJson({error:"Method not allowed"},405);
  if(url.pathname==="/demo/pause"){let s=await demoState(env);s.running=false;s.pausedAt=new Date().toISOString();await putDemoState(env,s);return secureJson({ok:true,running:false,message:"Новые входы остановлены; биржевые защитные стопы сохранены."});}
  let c=await getDemoCredentials(env);
  if(url.pathname==="/demo/start"){let s=await demoState(env);if(Number(s.globalCooldownUntil)>Date.now())throw new Error("Stoploss Guard: торговля приостановлена на 12 часов после трёх незапланированных закрытий.");let preflight=await demoPreflight(c);s=await demoState(env);s.running=true;s.lastHeartbeat=Date.now();s.startedAt=new Date().toISOString();s.preflight=preflight;await putDemoState(env,s);return secureJson({ok:true,running:true,environment:"BYBIT_DEMO",risk:DR,preflight});}
  if(url.pathname==="/demo/heartbeat"){
   let s=await demoState(env);
   if(!s.running)return secureJson({error:"Движок остановлен."},409);
   s.lastHeartbeat=Date.now();await putDemoState(env,s);
   let managed;
   try{managed=await manageDemoPositions(c,env);}
   catch(error){
    s=await demoState(env);s.running=false;s.pausedAt=new Date().toISOString();s.pauseReason="heartbeat_management_failed: "+String(error.message||error);await putDemoState(env,s);
    throw new Error("Heartbeat не прошёл проверку риска; торговля остановлена. "+String(error.message||error));
   }
   s=await demoState(env);
   if(s.running){s.lastHeartbeat=Date.now();await putDemoState(env,s);}
   return secureJson({ok:true,running:s.running===true,lastHeartbeat:s.lastHeartbeat,managed});
  }
  if(url.pathname==="/demo/tick"){let b;try{b=await req.json();}catch{return secureJson({error:"Некорректный JSON."},400);}return secureJson(await demoExecute(c,env,b));}
  return secureJson({error:"Not found"},404);
 }catch(e){return secureJson({ok:false,error:String(e&&e.message||"Ошибка торгового движка.")},409);}
}

async function demoAccountRoute(request,env,url){
 if(!await valid(request,env))return secureJson({error:"Authentication required"},401);
 if(request.method!=="GET")return secureJson({error:"Method not allowed"},405);
 const saved=await env.DEMO_CREDENTIALS.get("bybit-demo");
 if(!saved)return secureJson({error:"Сначала подключите Bybit Demo API Key."},409);
 let credentials;
 try{credentials=await decryptCredentials(env,saved);}catch{return secureJson({error:"Не удалось расшифровать сохранённые ключи."},503);}
 if(!credentials||credentials.market!=="linear"||credentials.product!=="USDT_PERPETUAL")return secureJson({error:"Неверная конфигурация аккаунта. Разрешён только USDT Perpetual Demo."},409);
 try{
  if(url.pathname==="/demo/account"){
   const result=await bybitDemoPrivateGet(credentials,"/v5/account/wallet-balance",{accountType:"UNIFIED",coin:"USDT"});
   const account=(result.list||[])[0]||{};
   const coin=(account.coin||[]).find(x=>x.coin==="USDT")||{};
   return secureJson({ok:true,environment:"BYBIT_DEMO",accountType:account.accountType||"UNIFIED",totalEquity:account.totalEquity??null,totalAvailableBalance:account.totalAvailableBalance??null,totalInitialMargin:account.totalInitialMargin??null,totalMaintenanceMargin:account.totalMaintenanceMargin??null,usdtWalletBalance:coin.walletBalance??null,usdtAvailableToWithdraw:coin.availableToWithdraw??null});
  }
  if(url.pathname==="/demo/positions"){
   const result=await bybitDemoPrivateGet(credentials,"/v5/position/list",{category:"linear",settleCoin:"USDT"});
   const positions=(result.list||[]).filter(p=>Number(p.size)>0).map(p=>({symbol:p.symbol,side:p.side,size:p.size,avgPrice:p.avgPrice,markPrice:p.markPrice,leverage:p.leverage,liqPrice:p.liqPrice,unrealisedPnl:p.unrealisedPnl,positionIM:p.positionIM,positionMM:p.positionMM,positionIdx:p.positionIdx}));
   return secureJson({ok:true,environment:"BYBIT_DEMO",positions});
  }
  return secureJson({error:"Not found"},404);
 }catch(error){return secureJson({error:String(error&&error.message||"Не удалось получить данные Bybit Demo.")},502);}
}
async function credentialsRoute(request,env,url){
 if(!await valid(request,env))return secureJson({error:"Authentication required"},401);
 if(request.method!=="GET"&&request.headers.get("Origin")!==url.origin)return secureJson({error:"Same-origin request required"},403);
 if(!env.DEMO_CREDENTIALS||!env.CREDENTIALS_ENCRYPTION_KEY)return secureJson({error:"Secure credential storage is not configured"},503);
 if(url.pathname==="/credentials/status"){
  if(request.method!=="GET")return secureJson({error:"Method not allowed"},405);
  const saved=await env.DEMO_CREDENTIALS.get("bybit-demo");
  if(!saved)return secureJson({configured:false,exchange:"Bybit Demo",mode:"demo",engineConfigured:true});
  try{
   const value=await decryptCredentials(env,saved);
   const healthy=Boolean(value&&typeof value.apiKey==="string"&&typeof value.apiSecret==="string"&&value.market==="linear"&&value.product==="USDT_PERPETUAL");
   const withdrawPermission=hasWithdrawPermission(value&&value.permissions);
   const futuresTradeAvailable=healthy&&!value.readOnly&&!withdrawPermission&&Array.isArray(value.permissions&&value.permissions.ContractTrade)&&value.permissions.ContractTrade.includes("Order")&&value.permissions.ContractTrade.includes("Position");
   return secureJson({configured:healthy,exchange:"Bybit Demo",mode:"demo",engineConfigured:true,futuresTradeAvailable,withdrawPermission,storage:"encrypted",error:healthy?undefined:"Сохранённые данные ключа повреждены. Подключите ключ заново."});
  }catch{return secureJson({configured:false,exchange:"Bybit Demo",mode:"demo",engineConfigured:true,storage:"unreadable",error:"Не удалось расшифровать сохранённые ключи. Проверьте CREDENTIALS_ENCRYPTION_KEY; при его смене ключи потребуется ввести заново."});}
 }
 if(url.pathname==="/credentials/remove"){
  if(request.method!=="DELETE")return secureJson({error:"Method not allowed"},405);
  await env.DEMO_CREDENTIALS.delete("bybit-demo");
  return secureJson({ok:true,configured:false,message:"Ключи Bybit Demo удалены"});
 }
 if(url.pathname!=="/credentials/save")return secureJson({error:"Not found"},404);
 if(request.method!=="POST")return secureJson({error:"Method not allowed"},405);
 const declaredLength=Number(request.headers.get("Content-Length")||0);
 if(declaredLength>20000)return secureJson({error:"Request too large"},413);
 let body;
 try{const raw=await request.text();if(new TextEncoder().encode(raw).length>20000)return secureJson({error:"Request too large"},413);body=JSON.parse(raw);}
 catch{return secureJson({error:"Некорректный JSON-запрос."},400);}
 if(!body||typeof body!=="object"||Array.isArray(body))return secureJson({error:"Некорректный формат запроса."},400);
 const apiKey=typeof body.apiKey==="string"?body.apiKey.trim():"";
 const apiSecret=typeof body.apiSecret==="string"?body.apiSecret.trim():"";
 const rsaKey=apiSecret.includes("-----BEGIN");
 const rsaMatch=rsaKey?apiSecret.match(/-----BEGIN ([A-Z ]+)-----[\s\S]*?-----END \1-----/):null;
 if(!apiKey||!apiSecret||apiKey.length>256||apiSecret.length>(rsaKey?16384:256)||!/^[A-Za-z0-9_-]+$/.test(apiKey)||(!rsaKey&&!/^[A-Za-z0-9_-]+$/.test(apiSecret))||(rsaKey&&(!rsaMatch||!["PRIVATE KEY","RSA PRIVATE KEY"].includes(rsaMatch[1]))))return secureJson({error:"Введите API Key и корректный HMAC API Secret либо незашифрованный RSA Private Key в PEM-формате."},400);
 let info;
 try{info=await bybitDemoRequest(apiKey,apiSecret,"/v5/user/query-api");}
 catch(error){return secureJson({error:String(error&&error.message||"Не удалось проверить ключ через Bybit Demo.")},400);}
 const permissions=info.permissions&&typeof info.permissions==="object"?info.permissions:{};
 const normalizedPermissions={};
 for(const [name,values] of Object.entries(permissions)){
  if(Array.isArray(values))normalizedPermissions[name]=values.filter(value=>typeof value==="string").slice(0,64);
 }
 try{
  const encrypted=await encryptCredentials(env,{apiKey,apiSecret,market:"linear",product:"USDT_PERPETUAL",permissions:normalizedPermissions,readOnly:Number(info.readOnly)===1,savedAt:Date.now(),keyType:rsaKey?"RSA":"HMAC"});
  await env.DEMO_CREDENTIALS.put("bybit-demo",encrypted);
  const withdrawPermission=hasWithdrawPermission(normalizedPermissions);
  const futuresTrade=Array.isArray(permissions.ContractTrade)&&permissions.ContractTrade.includes("Order")&&permissions.ContractTrade.includes("Position")&&Number(info.readOnly)!==1&&!withdrawPermission;
  return secureJson({ok:true,configured:true,engineConfigured:true,exchange:"Bybit Demo",engineMarket:"USDT Perpetual Futures only",keyType:rsaKey?"RSA":"HMAC",permissions:normalizedPermissions,readOnly:Number(info.readOnly)===1,futuresTradeAvailable:futuresTrade,withdrawPermission,message:futuresTrade?"Ключ проверен и сохранён. Движок ограничен фьючерсами USDT Perpetual Demo.":withdrawPermission?"Ключ сохранён, но торговля заблокирована: отключите Withdraw/вывод средств в разрешениях API-ключа.":"Ключ сохранён, но для торговли нужны Contract Trade: Order и Position, а также доступ без разрешения Withdraw."});
 }catch(error){return secureJson({error:"Не удалось безопасно сохранить ключи: "+String(error&&error.message||error)},503);}
}



const BROWSER_ASSETS = {"/browser-engine/index.html":"<!doctype html>\n<html lang=\"ru\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1,viewport-fit=cover\"><meta name=\"theme-color\" content=\"#000\"><title>Algo Bot · Browser Engine</title><style>:root{color-scheme:dark}body{margin:0;padding:20px;background:#000;color:#fff;font:15px system-ui;max-width:680px}h1{font-size:21px;font-weight:600}h2{font-size:16px;font-weight:600;margin:0 0 8px}button{background:#fff;color:#000;border:0;border-radius:6px;padding:12px 16px;font:inherit;margin:0 8px 12px 0}button:disabled{opacity:.55}button.danger{background:#000;color:#fff;border:1px solid #fff}.control-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin:12px 0 20px}.control-grid button{margin:0;width:100%}#engine-state{min-height:1.4em;color:#fff}input,textarea{display:block;box-sizing:border-box;width:100%;margin:6px 0 12px;padding:12px;border:1px solid #555;border-radius:6px;background:#111;color:#fff;font:inherit}textarea#api-secret{-webkit-text-security:disc}label{display:block;color:#ddd}form{margin:14px 0 18px}pre{white-space:pre-wrap;overflow-wrap:anywhere;border:1px solid #444;padding:14px;min-height:180px;line-height:1.5}p{color:#aaa;line-height:1.45}#credentials-state{min-height:1.4em;color:#fff}</style></head>\n<body><h1>Algo Bot · Browser Engine</h1>\n<section aria-labelledby=\"credentials-heading\">\n<h2 id=\"credentials-heading\">Подключение Bybit Demo</h2>\n<p>Ключи проверяются непосредственно через Bybit Demo API и сохраняются на сервере в зашифрованном виде. Используется только Demo Trading. Для торговли нужны Contract Trade: Order и Position; разрешение Withdraw запрещено. Используется только Bybit Demo USDT Perpetual Futures.</p>\n<form id=\"credentials-form\">\n<label for=\"api-key\">API Key</label><input id=\"api-key\" name=\"apiKey\" type=\"text\" autocomplete=\"off\" autocapitalize=\"off\" spellcheck=\"false\" required maxlength=\"256\">\n<label for=\"api-secret\">API Secret (HMAC) или RSA Private Key</label><textarea id=\"api-secret\" name=\"apiSecret\" autocomplete=\"off\" required maxlength=\"16384\" rows=\"3\" placeholder=\"Системный HMAC Secret или незашифрованный RSA PEM\"></textarea><button id=\"toggle-secret\" type=\"button\">Показать Secret</button>\n<button id=\"credentials-submit\" type=\"submit\">Проверить и сохранить ключи</button><button id=\"remove-credentials\" type=\"button\" class=\"danger\" hidden>Удалить сохранённые ключи</button>\n</form>\n<p id=\"credentials-state\" aria-live=\"polite\">Проверка подключения…</p>\n</section>\n<section aria-labelledby=\"engine-controls-heading\">\n<h2 id=\"engine-controls-heading\">Управление торговым движком</h2>\n<p id=\"engine-state\" aria-live=\"polite\">Проверяем подключение к движку…</p>\n<div class=\"control-grid\">\n<button type=\"button\" data-engine-action=\"start\">Запустить</button>\n<button type=\"button\" data-engine-action=\"pause\">Пауза</button>\n<button type=\"button\" data-engine-view=\"status\">Статус / позиции</button>\n<button type=\"button\" data-engine-view=\"balance\">Баланс</button>\n\n</div>\n</section>\n<button id=\"scan\" type=\"button\">Сканировать</button><pre id=\"output\" aria-live=\"polite\">Загрузка браузерного движка…</pre>\n<script src=\"./credentials.js\"></script><script src=\"./core.js\"></script><script src=\"./bybit-public.js\"></script><script src=\"./engine.js\"></script></body></html>\n","/browser-engine/credentials.js":"\"use strict\";\n(() => {\n  const form = document.getElementById(\"credentials-form\");\n  const keyInput = document.getElementById(\"api-key\");\n  const secretInput = document.getElementById(\"api-secret\");\n  const status = document.getElementById(\"credentials-state\");\n  const submit = document.getElementById(\"credentials-submit\");\n  const remove = document.getElementById(\"remove-credentials\");\n  const toggle = document.getElementById(\"toggle-secret\");\n  const output = document.getElementById(\"output\") || document.getElementById(\"out\");\n  const engineState = document.getElementById(\"engine-state\");\n\n  const show = value => {\n    if (output) output.textContent = typeof value === \"string\" ? value : JSON.stringify(value, null, 2);\n  };\n\n  async function readResponse(response) {\n    const raw = await response.text();\n    let data;\n    try { data = raw ? JSON.parse(raw) : {}; }\n    catch { data = { error: raw || \"Сервер вернул некорректный ответ.\" }; }\n    if (!response.ok) throw new Error(data.error || data.detail || data.message || (\"HTTP \" + response.status));\n    return data;\n  }\n\n  async function refreshCredentialsStatus() {\n    try {\n      const response = await fetch(\"/credentials/status\", {\n        cache: \"no-store\",\n        credentials: \"same-origin\",\n        signal: AbortSignal.timeout(10000)\n      });\n      const data = await readResponse(response);\n      status.textContent = data.configured\n        ? (data.withdrawPermission\n          ? \"Ключ сохранён, но торговля заблокирована: отключите разрешение Withdraw.\"\n          : data.futuresTradeAvailable\n            ? \"Ключ Bybit Demo проверен · разрешение на Futures Demo подтверждено\"\n            : \"Ключ действителен, но нужны Contract Trade: Order и Position.\")\n        : (data.error || \"Bybit Demo Futures ещё не подключён\");\n      if (remove) remove.hidden = !data.configured;\n    } catch (error) {\n      status.textContent = error.name === \"TimeoutError\"\n        ? \"Проверка статуса Bybit Demo превысила 10 секунд. Повторите попытку.\"\n        : (error.message || \"Не удалось проверить подключение\");\n      if (remove) remove.hidden = true;\n    }\n  }\n\n  if (toggle) toggle.addEventListener(\"click\", () => {\n    const visible = secretInput.style.webkitTextSecurity === \"none\";\n    secretInput.style.webkitTextSecurity = visible ? \"disc\" : \"none\";\n    toggle.textContent = visible ? \"Показать Secret\" : \"Скрыть Secret\";\n  });\n\n  if (remove) remove.addEventListener(\"click\", async () => {\n    if (!confirm(\"Удалить сохранённые зашифрованные ключи Bybit Demo?\")) return;\n    remove.disabled = true;\n    status.textContent = \"Удаляем ключи…\";\n    try {\n      const response = await fetch(\"/credentials/remove\", {\n        method: \"DELETE\", cache: \"no-store\", credentials: \"same-origin\",\n        signal: AbortSignal.timeout(10000)\n      });\n      const result = await readResponse(response);\n      status.textContent = \"Ключи Bybit Demo удалены\";\n      await refreshCredentialsStatus();\n    } catch (error) {\n      status.textContent = error.message;\n    } finally {\n      remove.disabled = false;\n    }\n  });\n\n  document.addEventListener(\"submit\", async event => {\n    if (!event.target || event.target.id !== \"credentials-form\") return;\n    event.preventDefault();\n    if (submit.disabled) return;\n    submit.disabled = true;\n    status.textContent = \"Проверяем ключи через Bybit Demo Futures…\";\n    try {\n      const response = await fetch(\"/credentials/save\", {\n        method: \"POST\",\n        credentials: \"same-origin\",\n        headers: { \"Content-Type\": \"application/json\", \"Accept\": \"application/json\" },\n        cache: \"no-store\",\n        signal: AbortSignal.timeout(25000),\n        body: JSON.stringify({ apiKey: keyInput.value.trim(), apiSecret: secretInput.value.trim() })\n      });\n      const result = await readResponse(response);\n      keyInput.value = \"\";\n      secretInput.value = \"\";\n      status.textContent = result.message + (result.engineConfigured\n        ? \" Торговый движок подключён.\"\n        : \" Важно: торговый движок пока не подключён.\");\n      await refreshCredentialsStatus();\n    } catch (error) {\n      status.textContent = error.name === \"TimeoutError\"\n        ? \"Проверка Bybit Demo заняла больше 25 секунд. Ключи не сохранены — проверьте соединение и повторите.\"\n        : (error.message || \"Ошибка подключения к Bybit Demo Futures\");\n    } finally {\n      submit.disabled = false;\n    }\n  });\n\n  async function demoRequest(path, method = \"GET\", body) {\n    const response = await fetch(\"/demo/\" + path, {\n      method, cache: \"no-store\", credentials: \"same-origin\",\n      headers: { \"Accept\": \"application/json\", ...(body ? { \"Content-Type\": \"application/json\" } : {}) },\n      body: body ? JSON.stringify(body) : undefined,\n      signal: AbortSignal.timeout(30000)\n    });\n    const raw = await response.text();\n    let data;\n    try { data = raw ? JSON.parse(raw) : {}; } catch { data = { error: raw }; }\n    if (!response.ok) throw new Error(data.error || (\"HTTP \" + response.status));\n    return data;\n  }\n\n  async function refreshEngineState() {\n    if (!engineState) return;\n    try {\n      const [account, engine] = await Promise.all([demoRequest(\"account\"), demoRequest(\"status\")]);\n      engineState.textContent = \"Bybit Demo · USDT equity: \" +\n        (account.totalEquity ?? \"н/д\") + \" · доступно: \" +\n        (account.totalAvailableBalance ?? \"н/д\") + \" USDT · \" +\n        (engine.running\n          ? (window.isTradingEnabled && window.isTradingEnabled()\n            ? \"ТОРГОВЛЯ ЗАПУЩЕНА\"\n            : \"Нажмите «Запустить», чтобы возобновить цикл в этой вкладке\")\n          : \"ПАУЗА\");\n    } catch (error) {\n      engineState.textContent = error.message;\n    }\n  }\n\n  async function runEngineButton(button) {\n    const action = button.dataset.engineAction;\n    const view = button.dataset.engineView;\n    button.disabled = true;\n    try {\n      if (action === \"start\") {\n        const result = await demoRequest(\"start\", \"POST\");\n        if (window.setTradingEnabled) window.setTradingEnabled(true);\n        show({ message: \"Bybit Demo Futures запущен. Серверная проверка пройдена.\", ...result });\n        if (window.triggerTradingScan) window.triggerTradingScan();\n      } else if (action === \"pause\") {\n        const result = await demoRequest(\"pause\", \"POST\");\n        if (window.setTradingEnabled) window.setTradingEnabled(false);\n        show(result);\n      } else if (action === \"panic\") {\n        show(\"Аварийное закрытие отключено: защитные стопы на бирже остаются активными. Для остановки новых входов нажмите «Пауза».\");\n      } else if (view === \"balance\") {\n        show(await demoRequest(\"account\"));\n      } else if (view === \"status\") {\n        show(await demoRequest(\"positions\"));\n      } else if (view) {\n        show(\"Этот раздел пока не подключён.\");\n      }\n      await refreshEngineState();\n    } catch (error) {\n      show(\"Не удалось получить данные Bybit Demo: \" + error.message);\n      await refreshEngineState();\n    } finally {\n      button.disabled = false;\n    }\n  }\n\n  document.addEventListener(\"click\", event => {\n    const button = event.target.closest(\"button[data-engine-action],button[data-engine-view]\");\n    if (button) {\n      event.preventDefault();\n      if (!button.disabled) runEngineButton(button);\n    }\n  });\n\n  refreshCredentialsStatus();\n  refreshEngineState();\n})();\n","/browser-engine/core.js":"\"use strict\";\nfunction ema(values, period) {\n  const out = Array(values.length).fill(NaN);\n  if (!Number.isInteger(period) || period < 1 || values.length < period || values.some(x => !Number.isFinite(x))) return out;\n  let value = values.slice(0, period).reduce((a, b) => a + b, 0) / period;\n  out[period - 1] = value;\n  const alpha = 2 / (period + 1);\n  for (let i = period; i < values.length; i++) out[i] = value = values[i] * alpha + value * (1 - alpha);\n  return out;\n}\nfunction rsi(values, period = 14) {\n  const out = Array(values.length).fill(NaN);\n  if (!Number.isInteger(period) || period < 1 || values.length <= period || values.some(x => !Number.isFinite(x))) return out;\n  let gain = 0, loss = 0;\n  for (let i = 1; i <= period; i++) { const d = values[i] - values[i - 1]; gain += Math.max(d, 0); loss += Math.max(-d, 0); }\n  gain /= period; loss /= period;\n  out[period] = loss === 0 ? (gain === 0 ? 50 : 100) : 100 - 100 / (1 + gain / loss);\n  for (let i = period + 1; i < values.length; i++) {\n    const d = values[i] - values[i - 1];\n    gain = (gain * (period - 1) + Math.max(d, 0)) / period;\n    loss = (loss * (period - 1) + Math.max(-d, 0)) / period;\n    out[i] = loss === 0 ? (gain === 0 ? 50 : 100) : 100 - 100 / (1 + gain / loss);\n  }\n  return out;\n}\nfunction atr(candles, period = 14) {\n  const tr = candles.map((x, i) => i === 0 ? x.high - x.low : Math.max(x.high - x.low, Math.abs(x.high - candles[i - 1].close), Math.abs(x.low - candles[i - 1].close)));\n  const out = Array(candles.length).fill(NaN);\n  if (!Number.isInteger(period) || period < 1 || candles.length < period) return out;\n  let value = tr.slice(0, period).reduce((a, b) => a + b, 0) / period;\n  out[period - 1] = value;\n  for (let i = period; i < tr.length; i++) out[i] = value = (value * (period - 1) + tr[i]) / period;\n  return out;\n}\nfunction adx(candles, period = 14) {\n  const n = candles.length, tr = Array(n).fill(0), plus = Array(n).fill(0), minus = Array(n).fill(0);\n  for (let i = 1; i < n; i++) {\n    const up = candles[i].high - candles[i - 1].high, down = candles[i - 1].low - candles[i].low;\n    plus[i] = up > down && up > 0 ? up : 0; minus[i] = down > up && down > 0 ? down : 0;\n    tr[i] = Math.max(candles[i].high - candles[i].low, Math.abs(candles[i].high - candles[i - 1].close), Math.abs(candles[i].low - candles[i - 1].close));\n  }\n  const dx = Array(n).fill(NaN), out = Array(n).fill(NaN);\n  if (!Number.isInteger(period) || period < 1 || n <= 2 * period) return out;\n  let trSum = 0, plusSum = 0, minusSum = 0;\n  for (let i = 1; i <= period; i++) { trSum += tr[i]; plusSum += plus[i]; minusSum += minus[i]; }\n  for (let i = period; i < n; i++) {\n    if (i > period) { trSum += tr[i] - trSum / period; plusSum += plus[i] - plusSum / period; minusSum += minus[i] - minusSum / period; }\n    const p = trSum ? 100 * plusSum / trSum : 0, m = trSum ? 100 * minusSum / trSum : 0;\n    dx[i] = p + m ? 100 * Math.abs(p - m) / (p + m) : 0;\n  }\n  const first = 2 * period - 1;\n  let value = dx.slice(period, first + 1).reduce((a, b) => a + b, 0) / period;\n  out[first] = value;\n  for (let i = first + 1; i < n; i++) out[i] = value = (value * (period - 1) + dx[i]) / period;\n  return out;\n}\nfunction analyzeCandles(candles) {\n  if (!Array.isArray(candles) || candles.length < 220) return { valid: false, reason: \"Недостаточно закрытых свечей (нужно минимум 220).\" };\n  for (let i = 0; i < candles.length; i++) {\n    const x = candles[i];\n    if (!x || ![x.startTime, x.open, x.high, x.low, x.close, x.volume].every(Number.isFinite) || x.open <= 0 || x.close <= 0 || x.low <= 0 || x.high < Math.max(x.open, x.close, x.low) || x.low > Math.min(x.open, x.close) || x.volume < 0)\n      return { valid: false, reason: \"Обнаружены некорректные свечи.\" };\n    if (i && x.startTime <= candles[i - 1].startTime) return { valid: false, reason: \"Свечи не отсортированы или содержат дубликаты.\" };\n  }\n  const closes = candles.map(x => x.close);\n  const e20 = ema(closes, 20), e50 = ema(closes, 50), e200 = ema(closes, 200), rs = rsi(closes), ats = atr(candles), ads = adx(candles);\n  const i = candles.length - 1, last = candles[i], prior = candles.slice(i - 20, i);\n  const priorHigh = Math.max(...prior.map(x => x.high)), priorLow = Math.min(...prior.map(x => x.low));\n  const range = last.high - last.low, averageVolume = candles.slice(i - 19, i + 1).reduce((sum, x) => sum + x.volume, 0) / 20;\n  const atrPct = ats[i] / last.close, values = [e20[i], e50[i], e200[i], rs[i], ats[i], ads[i], atrPct, averageVolume];\n  const valid = values.every(Number.isFinite) && averageVolume > 0 && range > 0 && closes[i - 3] > 0;\n  if (!valid) return { valid: false, reason: \"Индикаторы не прошли проверку качества.\" };\n  return { valid: true, reason: \"OK\", close: last.close, volume: last.volume, ema20: e20[i], ema50: e50[i], ema200: e200[i], rsi: rs[i], atr: ats[i], adx: ads[i], atrPct, roc3: last.close / closes[i - 3] - 1, volumeRatio: last.volume / averageVolume, priorHigh, priorLow, closeLocation: (last.close - last.low) / range, bodyRatio: Math.abs(last.close - last.open) / range };\n}\nfunction analyzeMicrostructure(book, trades, now = Date.now()) {\n  if (!book || !Array.isArray(book.bids) || !Array.isArray(book.asks) || !Array.isArray(trades) || !book.bids.length || !book.asks.length)\n    return { valid: false, reason: \"Нет данных стакана или последних сделок.\" };\n  if (!Number.isFinite(book.timestamp) || book.timestamp <= 0 || now - book.timestamp > 15000 || book.timestamp - now > 5000)\n    return { valid: false, reason: \"Стакан устарел или имеет неверную временную метку.\" };\n  const bids = book.bids.filter(x => Array.isArray(x) && x.length >= 2 && x[0] > 0 && x[1] > 0 && x.every(Number.isFinite)).sort((a, b) => b[0] - a[0]).slice(0, 10);\n  const asks = book.asks.filter(x => Array.isArray(x) && x.length >= 2 && x[0] > 0 && x[1] > 0 && x.every(Number.isFinite)).sort((a, b) => a[0] - b[0]).slice(0, 10);\n  if (!bids.length || !asks.length || bids[0][0] >= asks[0][0]) return { valid: false, reason: \"Стакан некорректен или пересечён.\" };\n  const cleanTrades = trades.filter(t => t && Number.isFinite(t.price) && Number.isFinite(t.size) && Number.isFinite(t.timestamp) && t.price > 0 && t.size > 0 && t.timestamp > 0 && t.timestamp <= now + 5000 && now - t.timestamp <= 60000 && (t.side === \"Buy\" || t.side === \"Sell\"));\n  if (!cleanTrades.length) return { valid: false, reason: \"Нет свежих публичных сделок за последнюю минуту.\" };\n  const bid = bids[0][0], ask = asks[0][0], mid = (bid + ask) / 2, spreadPct = (ask - bid) / mid;\n  const bidDepth = bids.reduce((s, x) => s + x[0] * x[1], 0), askDepth = asks.reduce((s, x) => s + x[0] * x[1], 0);\n  const depthTotal = bidDepth + askDepth;\n  if (!Number.isFinite(depthTotal) || depthTotal <= 0) return { valid: false, reason: \"Недостаточная глубина стакана.\" };\n  const imbalance = (bidDepth - askDepth) / depthTotal;\n  const buy = cleanTrades.filter(t => t.side === \"Buy\").reduce((s, t) => s + t.price * t.size, 0);\n  const sell = cleanTrades.filter(t => t.side === \"Sell\").reduce((s, t) => s + t.price * t.size, 0);\n  const total = buy + sell;\n  if (!Number.isFinite(total) || total <= 0) return { valid: false, reason: \"Недостаточный объём последних сделок.\" };\n  return { valid: true, bid, ask, spreadPct, bidDepth, askDepth, imbalance, aggressiveBuyRatio: buy / total, tradeCount: cleanTrades.length, reason: \"OK\" };\n}\nfunction evaluateSignals(m15, h1, h4, micro) {\n  const frames = [m15, h1, h4];\n  if (frames.some(x => !x || !x.valid)) return { long: false, short: false, reason: \"Нет корректных данных по всем таймфреймам.\" };\n  if (!micro || !micro.valid) return { long: false, short: false, reason: \"Анализ заблокирован: микроструктура рынка не прошла проверку.\" };\n  if (micro.spreadPct > 0.0005) return { long: false, short: false, reason: \"Анализ заблокирован: спред выше утверждённого лимита риска 0,05%.\" };\n  const x = m15;\n  const quality = x.adx >= 22 && x.volume > 0 && x.volumeRatio >= 1.2 && x.atrPct >= 0.0005 && x.atrPct <= 0.008 && x.bodyRatio >= 0.3;\n  const longTrend = frames.every(y => y.ema20 > y.ema50 && y.ema50 > y.ema200);\n  const shortTrend = frames.every(y => y.ema20 < y.ema50 && y.ema50 < y.ema200);\n  const longBreak = x.close > x.priorHigh + 0.1 * x.atr && x.closeLocation >= 0.7 && x.close - x.priorHigh <= 1.5 * x.atr;\n  const shortBreak = x.close < x.priorLow - 0.1 * x.atr && x.closeLocation <= 0.3 && x.priorLow - x.close <= 1.5 * x.atr;\n  const longMom = x.roc3 > 0.001 && x.rsi >= 52 && x.rsi <= 72;\n  const shortMom = x.roc3 < -0.001 && x.rsi >= 28 && x.rsi <= 48;\n  const longFlow = micro.aggressiveBuyRatio >= 0.55 && micro.imbalance >= 0.05;\n  const shortFlow = micro.aggressiveBuyRatio <= 0.45 && micro.imbalance <= -0.05;\n  const long = quality && longTrend && longMom && longBreak && longFlow;\n  const short = quality && shortTrend && shortMom && shortBreak && shortFlow;\n  return { long, short, reason: long || short ? \"Сигнал подтверждён локально; Worker повторно проверяет рынок и риск перед ордером.\" : \"Условия стратегии не совпали.\" };\n}\nif (typeof window !== \"undefined\") Object.assign(window, { ema, rsi, atr, adx, analyzeCandles, analyzeMicrostructure, evaluateSignals });\nif (typeof module !== \"undefined\") module.exports = { ema, rsi, atr, adx, analyzeCandles, analyzeMicrostructure, evaluateSignals };","/browser-engine/bybit-public.js":"\"use strict\";\nconst BASE_URL = \"https://api.bybit.com\";\nconst REQUEST_TIMEOUT_MS = 10000;\nasync function request(path, params, fetchImpl = fetch) {\n  const url = new URL(path, BASE_URL);\n  url.search = new URLSearchParams(params);\n  const controller = typeof AbortController !== \"undefined\" ? new AbortController() : null;\n  const timer = controller ? setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS) : null;\n  try {\n    const response = await fetchImpl(url.toString(), { method: \"GET\", cache: \"no-store\", ...(controller ? { signal: controller.signal } : {}) });\n    if (!response || !response.ok) throw new Error(\"Bybit market request failed: HTTP \" + (response ? response.status : \"no response\"));\n    const payload = await response.json();\n    if (!payload || payload.retCode !== 0 || !payload.result) throw new Error(\"Invalid Bybit market response: \" + (payload && payload.retMsg || \"unknown error\"));\n    return payload.result;\n  } catch (error) {\n    if (error && error.name === \"AbortError\") throw new Error(\"Bybit public request timed out after 10 seconds\");\n    throw error;\n  } finally { if (timer !== null) clearTimeout(timer); }\n}\nasync function fetchKlines(symbol, interval, limit = 250, fetchImpl = fetch) {\n  if (!/^[A-Z0-9]+$/.test(symbol)) throw new Error(\"Invalid symbol\");\n  if (![\"15\", \"60\", \"240\"].includes(String(interval))) throw new Error(\"Unsupported timeframe\");\n  const result = await request(\"/v5/market/kline\", { category: \"linear\", symbol, interval: String(interval), limit: String(limit) }, fetchImpl);\n  if (!Array.isArray(result.list)) throw new Error(\"Invalid candle list\");\n  const duration = Number(interval) * 60000;\n  const candles = result.list.map(r => ({ startTime: Number(r[0]), open: Number(r[1]), high: Number(r[2]), low: Number(r[3]), close: Number(r[4]), volume: Number(r[5]) }))\n    .filter(c => [c.startTime, c.open, c.high, c.low, c.close, c.volume].every(Number.isFinite) && c.open > 0 && c.close > 0 && c.low > 0 && c.high >= Math.max(c.open, c.close, c.low) && c.low <= Math.min(c.open, c.close) && c.volume >= 0 && c.startTime + duration <= Date.now())\n    .sort((a, b) => a.startTime - b.startTime);\n  if (!candles.length) throw new Error(\"No valid closed candles returned for \" + symbol);\n  if (Date.now() - (candles[candles.length - 1].startTime + duration) > duration * 2)\n    throw new Error(\"Latest closed candle is stale for \" + symbol + \" (\" + interval + \"m)\");\n  return candles;\n}\nasync function fetchOrderBook(symbol, fetchImpl = fetch) {\n  if (!/^[A-Z0-9]+$/.test(symbol)) throw new Error(\"Invalid symbol\");\n  const result = await request(\"/v5/market/orderbook\", { category: \"linear\", symbol, limit: \"50\" }, fetchImpl);\n  if (!Array.isArray(result.b) || !Array.isArray(result.a)) throw new Error(\"Invalid order book\");\n  const bids = result.b.map(([price, size]) => [Number(price), Number(size)]).filter(x => x.every(Number.isFinite) && x[0] > 0 && x[1] > 0);\n  const asks = result.a.map(([price, size]) => [Number(price), Number(size)]).filter(x => x.every(Number.isFinite) && x[0] > 0 && x[1] > 0);\n  const timestamp = Number(result.ts);\n  if (!bids.length || !asks.length || !Number.isFinite(timestamp) || timestamp <= 0) throw new Error(\"Invalid or empty order book\");\n  return { bids, asks, timestamp };\n}\nasync function fetchRecentTrades(symbol, fetchImpl = fetch) {\n  if (!/^[A-Z0-9]+$/.test(symbol)) throw new Error(\"Invalid symbol\");\n  const result = await request(\"/v5/market/recent-trade\", { category: \"linear\", symbol, limit: \"100\" }, fetchImpl);\n  if (!Array.isArray(result.list)) throw new Error(\"Invalid recent-trade list\");\n  return result.list.map(t => ({ price: Number(t.price), size: Number(t.size), side: t.side, timestamp: Number(t.time) }))\n    .filter(t => t.price > 0 && t.size > 0 && Number.isFinite(t.price) && Number.isFinite(t.size) && Number.isFinite(t.timestamp) && t.timestamp > 0 && (t.side === \"Buy\" || t.side === \"Sell\"));\n}\nasync function fetchMarketConfirmation(symbol, fetchImpl = fetch) {\n  const [book, trades] = await Promise.all([fetchOrderBook(symbol, fetchImpl), fetchRecentTrades(symbol, fetchImpl)]);\n  return { book, trades };\n}\nasync function loadMarketFrames(symbol, fetchImpl = fetch) {\n  const [m15, h1, h4] = await Promise.all([fetchKlines(symbol, \"15\", 250, fetchImpl), fetchKlines(symbol, \"60\", 250, fetchImpl), fetchKlines(symbol, \"240\", 250, fetchImpl)]);\n  return { m15, h1, h4 };\n}\nif (typeof window !== \"undefined\") Object.assign(window, { fetchKlines, fetchOrderBook, fetchRecentTrades, fetchMarketConfirmation, loadMarketFrames });\nif (typeof module !== \"undefined\") module.exports = { fetchKlines, fetchOrderBook, fetchRecentTrades, fetchMarketConfirmation, loadMarketFrames };","/browser-engine/engine.js":"\"use strict\";\nconst symbols = [\"BTCUSDT\", \"ETHUSDT\"];\nlet running = false, timer = null, scanning = false, tradingEnabled = false;\nconst output = document.getElementById(\"output\"), runButton = document.getElementById(\"run\");\nfunction render(value) { output.textContent = value; }\nfunction format(value, digits = 3) { return Number.isFinite(value) ? value.toFixed(digits) : \"н/д\"; }\nasync function tradingRequest(path,body){\n  const response=await fetch(\"/demo/\"+path,{method:\"POST\",credentials:\"same-origin\",cache:\"no-store\",headers:{\"Content-Type\":\"application/json\",\"Accept\":\"application/json\"},body:JSON.stringify(body||{}),signal:AbortSignal.timeout(30000)});\n  const data=await response.json().catch(()=>({error:\"Некорректный ответ торгового Worker.\"}));\n  if(!response.ok)throw new Error(data.error||(\"HTTP \"+response.status));\n  return data;\n}\nwindow.setTradingEnabled=value=>{tradingEnabled=value===true;if(tradingEnabled&&!running)start();if(!tradingEnabled&&running)stop();};\nwindow.isTradingEnabled=()=>tradingEnabled;\nwindow.triggerTradingScan=()=>{if(tradingEnabled)scan();};\nasync function scan() {\n  if (scanning) return;\n  scanning = true;\n  render(\"Получение публичных рыночных данных…\");\n  const reports = [];\n  try {\n    for (const symbol of symbols) {\n      try {\n        const [frames, confirmation] = await Promise.all([window.loadMarketFrames(symbol), window.fetchMarketConfirmation(symbol)]);\n        const m15 = window.analyzeCandles(frames.m15), h1 = window.analyzeCandles(frames.h1), h4 = window.analyzeCandles(frames.h4);\n        const micro = window.analyzeMicrostructure(confirmation.book, confirmation.trades);\n        const signal = window.evaluateSignals(m15, h1, h4, micro);\n        if(tradingEnabled){\n          let heartbeat;\n          try{heartbeat=await tradingRequest(\"heartbeat\",{});}catch(error){window.setTradingEnabled(false);throw error;}\n          if(heartbeat.managed&&heartbeat.managed.length)reports.push(\"УПРАВЛЕНИЕ ПОЗИЦИЯМИ: \"+JSON.stringify(heartbeat.managed));\n          if(heartbeat.running===false){window.setTradingEnabled(false);reports.push(\"Риск-менеджер остановил торговый цикл.\");}\n          const side=signal.long?\"long\":signal.short?\"short\":null;\n          if(side){\n            try{\n              const result=await tradingRequest(\"tick\",{symbol,side,candleStart:frames.m15[frames.m15.length-1].startTime});\n              reports.push(symbol+\" · ОРДЕР BYBIT DEMO: \"+JSON.stringify(result));\n            }catch(error){reports.push(symbol+\" · ВХОД ЗАБЛОКИРОВАН: \"+error.message);}\n          }\n        }\n        reports.push([\n          symbol + \" · \" + (m15.valid && h1.valid && h4.valid ? \"данные получены\" : \"ошибка качества данных\"),\n          \"Цена: \" + (m15.valid ? m15.close : \"н/д\"),\n          \"15m: RSI \" + format(m15.rsi, 1) + \" · ADX \" + format(m15.adx, 1) + \" · ATR \" + format(m15.atrPct * 100, 3) + \"%\",\n          \"1h: EMA20/50/200 \" + [h1.ema20, h1.ema50, h1.ema200].map(x => format(x, 2)).join(\" / \"),\n          \"4h: EMA20/50/200 \" + [h4.ema20, h4.ema50, h4.ema200].map(x => format(x, 2)).join(\" / \"),\n          \"Стакан: \" + (micro.valid ? \"спред \" + format(micro.spreadPct * 100, 3) + \"% · дисбаланс \" + format(micro.imbalance, 3) : micro.reason),\n          \"Поток сделок: \" + (micro.valid ? \"buy \" + format(micro.aggressiveBuyRatio * 100, 1) + \"% · \" + micro.tradeCount + \" сделок\" : \"н/д\"),\n          \"Стратегия: \" + (signal.long ? \"LONG-кандидат\" : signal.short ? \"SHORT-кандидат\" : \"нет\") + \" — \" + signal.reason\n        ].join(\"\\n\"));\n      } catch (error) { reports.push(symbol + \"\\nОшибка получения данных: \" + error.message); }\n    }\n    render(\"ALGO BOT · BYBIT DEMO FUTURES\\nПоследнее обновление: \" + new Date().toLocaleString() + \"\\n\\n\" + reports.join(\"\\n\\n\") +\n      \"\\n\\nТорговля: \"+(tradingEnabled?\"активна в Bybit Demo\":\"остановлена\")+\". Worker повторно проверяет каждый сигнал и риск перед ордером. Safari может приостановить вкладку в фоне.\");\n  } finally { scanning = false; }\n}\nfunction stop() {\n  running = false;\n  if (timer !== null) clearInterval(timer);\n  timer = null;\n  if (runButton) runButton.textContent = \"Запустить мониторинг\";\n}\nfunction start() {\n  if (running) return;\n  running = true;\n  if (runButton) runButton.textContent = \"Остановить мониторинг\";\n  scan();\n  timer = setInterval(() => { if (document.visibilityState === \"visible\") scan(); }, 60000);\n}\ndocument.getElementById(\"scan\").addEventListener(\"click\", scan);\nif (runButton) runButton.addEventListener(\"click\", () => running ? stop() : start());\ndocument.addEventListener(\"visibilitychange\", () => { if (document.visibilityState === \"visible\" && running) scan(); });\nscan();"};

export default {
 async fetch(request,env){
  const url=new URL(request.url);

  if (url.pathname === "/browser-engine") return Response.redirect(new URL("/browser-engine/", url), 308);
  if (url.pathname === "/browser-engine/" || url.pathname.startsWith("/browser-engine/")) {
   if (!await valid(request, env)) {
    const login = LOGIN_HTML.replace('location.replace("/")', 'location.replace(location.pathname + location.search)');
    return secureResponse(login, 200, {"content-type":"text/html; charset=utf-8"});
   }
   const key = url.pathname === "/browser-engine/" ? "/browser-engine/index.html" : url.pathname;
   const asset = BROWSER_ASSETS[key];
   if (typeof asset !== "string") return secureResponse("Not found", 404, {"content-type":"text/plain; charset=utf-8"});
   const type = key.endsWith(".html") ? "text/html; charset=utf-8" : "text/javascript; charset=utf-8";
   return secureResponse(asset, 200, {
    "content-type": type,
    "content-security-policy": "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self' https://api.bybit.com; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
   });
  }


  if(url.pathname==='/auth/login'&&request.method==='POST'){if(request.headers.get('Origin')!==url.origin)return secureJson({error:'Forbidden'},403);if(!env.APP_ACCESS_PASSWORD||!env.APP_SESSION_SECRET)return secureJson({error:'Authentication unavailable'},503);let b;try{b=await request.json()}catch{return secureJson({error:'Invalid request'},400)}const s=typeof b.password==='string'?b.password:'';if(s.length>256)return secureJson({error:'Invalid credentials'},401);const a=new Uint8Array(await crypto.subtle.digest('SHA-256',enc(s))),z=new Uint8Array(await crypto.subtle.digest('SHA-256',enc(env.APP_ACCESS_PASSWORD)));let d=0;for(let i=0;i<a.length;i++)d|=a[i]^z[i];if(d)return secureJson({error:'Invalid credentials'},401);const age=604800,t=await issue(env,Math.floor(Date.now()/1000)+age);return secureJson({ok:true},200,{'set-cookie':'site_session='+t+'; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age='+age})}
  if(url.pathname==='/auth/logout'&&request.method==='POST'){if(request.headers.get('Origin')!==url.origin)return secureJson({error:'Forbidden'},403);return secureJson({ok:true},200,{'set-cookie':'site_session=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0'})}
  if(url.pathname==='/auth/session')return secureJson({authenticated:await valid(request,env)});
  if(["/demo/start","/demo/pause","/demo/status","/demo/heartbeat","/demo/tick"].includes(url.pathname))return demoTradingRoute(request,env,url);
  if(url.pathname==="/demo/account"||url.pathname==="/demo/positions")return demoAccountRoute(request,env,url);
  if(url.pathname.startsWith("/credentials/"))return credentialsRoute(request,env,url);
  if(url.pathname==="/health")return Response.json({ok:true,service:"algo-bot-site",backendConfigured:Boolean(env.BOT_API_URL)});
  if(url.pathname.startsWith("/api/v1/")){
   if(!await valid(request,env))return secureJson({error:"Authentication required"},401);
   if(!env.BOT_API_URL)return Response.json({error:"Trading engine API is not connected yet."},{status:503});
   let upstream;try{upstream=new URL(env.BOT_API_URL);}catch{return Response.json({error:"BOT_API_URL is invalid."},{status:500});}
   upstream.pathname=url.pathname;upstream.search=url.search;
   const headers=new Headers(request.headers);headers.delete("host");headers.delete("cf-connecting-ip");
   const init={method:request.method,headers,redirect:"manual"};
   if(request.method!=="GET"&&request.method!=="HEAD")init.body=request.body;
   return fetch(new Request(upstream.toString(),init));
  }
  if(url.pathname==="/"||url.pathname==="/index.html"){if(!await valid(request,env))return secureResponse(LOGIN_HTML,200,{"content-type":"text/html; charset=utf-8"});return Response.redirect(new URL("/browser-engine/",url),302);}
  return new Response("Not found",{status:404});
 }
};