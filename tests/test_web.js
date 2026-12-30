// node tests/test_web.js : проверяет повторные нажатия и корректную обработку недоступного API.
const fs = require("fs"), path = require("path"), assert = require("assert");
const html = fs.readFileSync(path.join(__dirname, "../web/index.html"), "utf8");
const code = html.split("<script>")[1].split("</script>")[0];
const els = {}, calls = [];
let clickHandler;
const makeButton = (dataset) => ({
  dataset: { ...dataset }, disabled: false,
  closest: selector => selector ? button : null
});
const button = makeButton({ view: "balance" });
global.document = {
  getElementById: id => els[id] ||= { value: "", textContent: "", dataset: {} },
  addEventListener: (name, handler) => { if (name === "click") clickHandler = handler; }
};
global.confirm = () => true;
global.setInterval = () => {};
global.fetch = async (url, options = {}) => {
  calls.push((options.method || "GET") + " " + url);
  return { ok: false, status: 503, json: async () => ({}), text: async () => "Trading engine API is not connected yet." };
};
eval(code);
const tick = () => new Promise(resolve => setTimeout(resolve, 20));
(async () => {
  await tick(); // initial status request
  clickHandler({ target: { closest: () => button }, preventDefault() {} });
  await tick();
  assert.equal(button.disabled, false, "кнопка должна разблокироваться после ошибки API");
  const afterFirst = calls.length;
  clickHandler({ target: { closest: () => button }, preventDefault() {} });
  await tick();
  assert(calls.length > afterFirst, "повторное нажатие должно отправить новый запрос");
  assert(calls.some(c => c.endsWith("/api/v1/balance")), "запрос баланса не отправлен");
  assert(!html.includes('id="login"'), "форма входа не должна отображаться");
  for (const control of ['data-act="start"', 'data-act="pause"', 'data-act="panic"',
                        'data-view="status"', 'data-view="balance"',
                        'data-view="trades?limit=20"', 'data-view="logs?limit=30"']) {
    assert(html.includes(control), "missing dashboard control: " + control);
  }
  assert(html.includes('id="credentials-form"'), "Bybit Demo credentials form must be on the main page");
  assert(html.includes('id="remove-credentials"'), "saved credentials removal control must be present");
  const worker = fs.readFileSync(path.join(__dirname, "../worker.js"), "utf8");
  assert(worker.includes('return secureResponse(HTML,200'), "Worker root route must serve the trading dashboard");
  assert(html.includes('data-act="start"') && html.includes('data-act="pause"') &&
         html.includes('data-act="panic"'), "основные управляющие кнопки должны присутствовать");
  console.log("web OK: repeated clicks remain active after API errors");
})().catch(error => { console.error(error); process.exitCode = 1; });
