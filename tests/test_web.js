// node tests/test_web.js : проверяет вызовы REST API и аварийный сценарий.
const fs = require("fs"), path = require("path"), assert = require("assert");
const html = fs.readFileSync(path.join(__dirname, "../web/index.html"), "utf8");
const code = html.split("<script>")[1].split("</script>")[0];
const els = {}, calls = [];
const el = () => ({ value: "x", textContent: "", dataset: {}, hidden: false });
const buttons = (attr) => [...html.matchAll(new RegExp(`data-${attr}="([^"]+)"`, "g"))]
  .map(m => ({ dataset: { [attr]: m[1] } }));
const acts = buttons("act"), views = buttons("view");
global.document = {
  getElementById: id => els[id] ||= el(),
  querySelectorAll: q => q === "[data-act]" ? acts : views
};
global.confirm = () => true;
global.setInterval = () => {};
global.fetch = async (url, o = {}) => {
  const call = (o.method || "GET") + " " + url.replace("/api/v1/", "");
  calls.push(call);
  return { ok: true, status: 200, json: async () => ({
    access_token: "a", refresh_token: "r", state: "running", demo_trading: true,
    trading_mode: "futures"
  }), text: async () => "" };
};
eval(code);
const tick = () => new Promise(r => setTimeout(r, 30));
(async () => {
  els.enter.onclick(); await tick();
  for (const b of [...acts, ...views]) { b.onclick(); await tick(); }
  for (const c of ["POST token/login", "POST start", "POST pause", "POST forceexit",
                   "GET status", "GET balance", "GET trades?limit=20", "GET logs?limit=30"])
    assert(calls.includes(c), "нет вызова " + c);
  assert(!calls.some(c => c.includes("stopentry")), "нельзя использовать stopentry endpoint");
  assert(!html.includes('data-act="stop"'), "опасная остановка процесса не должна быть доступна обычной кнопкой");
  console.log("web OK,", calls.length, "вызовов");
})().catch(e => { console.error(e); process.exitCode = 1; });
