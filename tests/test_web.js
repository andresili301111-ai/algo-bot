// node tests/test_web.js: verifies the Safari UI is wired to the authenticated Demo execution Worker.
const fs = require("node:fs"), path = require("node:path"), assert = require("node:assert/strict");
const root = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(root, "browser-engine/index.html"), "utf8");
const credentials = fs.readFileSync(path.join(root, "browser-engine/credentials.js"), "utf8");
const engine = fs.readFileSync(path.join(root, "browser-engine/engine.js"), "utf8");
const worker = fs.readFileSync(path.join(root, "worker.js"), "utf8");

for (const control of [
  'data-engine-action="start"',
  'data-engine-action="pause"',
  'data-engine-view="status"',
  'data-engine-view="balance"',
  'id="credentials-form"',
  'id="remove-credentials"'
]) assert(html.includes(control), "missing Safari trading control: " + control);

for (const obsolete of [
  'data-engine-action="panic"',
  'data-engine-view="trades?limit=20"',
  'data-engine-view="logs?limit=30"',
  'id="run"'
]) assert(!html.includes(obsolete), "obsolete/unimplemented control remains: " + obsolete);

assert(credentials.includes('demoRequest("start", "POST")'), "Start must call the Worker preflight endpoint");
assert(credentials.includes('demoRequest("pause", "POST")'), "Pause must stop new entries on the Worker");
assert(credentials.includes('window.setTradingEnabled(true)'), "Start must activate the Safari scan loop");
assert(engine.includes('tradingRequest("heartbeat"'), "Safari must heartbeat while visible");
assert(engine.includes('tradingRequest("tick"'), "signals must be sent to server-side execution");
assert(engine.includes('candleStart:frames.m15'), "signal must include its closed-candle timestamp");

assert(worker.includes('return Response.redirect(new URL("/browser-engine/",url),302)'), "root must route to the Safari trading UI");
for (const route of [
  '"/demo/start"',
  '"/demo/pause"',
  '"/demo/status"',
  '"/demo/heartbeat"',
  '"/demo/tick"',
  '"/v5/order/create"',
  '"/v5/position/trading-stop"'
]) assert(worker.includes(route), "missing server execution route/endpoint: " + route);

console.log("web OK: Safari Start/Pause controls, visible-tab heartbeat, server-side Demo order execution and minimal UI");
