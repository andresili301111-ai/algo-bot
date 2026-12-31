const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createHmac } = require("node:crypto");

const source = fs.readFileSync(path.join(__dirname, "../worker.js"), "utf8");
const workerUrl = "data:text/javascript;base64," + Buffer.from(source).toString("base64");

(async () => {
  const { default: worker } = await import(workerUrl);
  const originalFetch = global.fetch;
  const apiKey = "DemoKey12345";
  const apiSecret = "DemoSecret987654321";
  let bybitCode = 0;
  let bybitResult = null;
  let signedRequestChecked = false;
  const values = new Map();
  const env = {
    APP_ACCESS_PASSWORD: "test-site-password",
    APP_SESSION_SECRET: "test-session-secret-long-enough",
    CREDENTIALS_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
    DEMO_CREDENTIALS: {
      get: async key => values.get(key) || null,
      put: async (key, value) => values.set(key, value),
      delete: async key => values.delete(key)
    }
  };

  global.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url);
    if (url.hostname !== "api-demo.bybit.com") throw new Error("Unexpected upstream: " + url.hostname);
    if (url.pathname === "/v5/market/time") {
      return Response.json({ retCode: 0, time: Date.now() });
    }
    if (url.pathname === "/v5/user/query-api") {
      const headers = new Headers(init.headers || (input instanceof Request ? input.headers : undefined));
      const timestamp = headers.get("X-BAPI-TIMESTAMP");
      const recvWindow = headers.get("X-BAPI-RECV-WINDOW");
      const signature = createHmac("sha256", apiSecret)
        .update(timestamp + apiKey + recvWindow)
        .digest("hex");
      assert.equal(headers.get("X-BAPI-API-KEY"), apiKey);
      assert.equal(recvWindow, "10000");
      assert.equal(headers.get("X-BAPI-SIGN-TYPE"), "2");
      assert.equal(headers.get("X-BAPI-SIGN"), signature);
      assert.equal(signature.length, 64);
      signedRequestChecked = true;
      return Response.json(bybitCode === 0
        ? { retCode: 0, result: bybitResult || { readOnly: 0, permissions: {
            ContractTrade: ["Order", "Position"], Spot: [], Wallet: []
          } } }
        : { retCode: bybitCode, retMsg: "invalid sign" });
    }
    throw new Error("Unexpected Bybit endpoint: " + url.pathname);
  };

  try {
    const login = await worker.fetch(new Request("https://bot.example/auth/login", {
      method: "POST",
      headers: { Origin: "https://bot.example", "Content-Type": "application/json" },
      body: JSON.stringify({ password: env.APP_ACCESS_PASSWORD })
    }), env);
    assert.equal(login.status, 200);
    const cookie = login.headers.get("set-cookie").split(";")[0];

    const save = await worker.fetch(new Request("https://bot.example/credentials/save", {
      method: "POST",
      headers: { Origin: "https://bot.example", Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ apiKey, apiSecret })
    }), env);
    assert.equal(save.status, 200, await save.clone().text());
    assert.equal(signedRequestChecked, true);
    assert.equal(values.has("bybit-demo"), true);
    assert(!values.get("bybit-demo").includes(apiSecret), "secret must be encrypted in KV");

    const status = await worker.fetch(new Request("https://bot.example/credentials/status", {
      headers: { Cookie: cookie }
    }), env);
    const statusBody = await status.json();
    assert.equal(status.status, 200);
    assert.equal(statusBody.configured, true);
    assert.equal(statusBody.engineConfigured, false, "credentials must not imply a deployed trading engine");
    assert(!JSON.stringify(statusBody).includes(apiSecret), "status must never return API secret");

    const remove = await worker.fetch(new Request("https://bot.example/credentials/remove", {
      method: "DELETE",
      headers: { Origin: "https://bot.example", Cookie: cookie }
    }), env);
    assert.equal(remove.status, 200);
    assert.equal(values.has("bybit-demo"), false);

    bybitResult = { readOnly: 0, permissions: {
      ContractTrade: ["Order", "Position"], Spot: ["SpotTrade"], Wallet: []
    } };
    const unsafePermissions = await worker.fetch(new Request("https://bot.example/credentials/save", {
      method: "POST",
      headers: { Origin: "https://bot.example", Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ apiKey, apiSecret })
    }), env);
    const unsafeBody = await unsafePermissions.json();
    assert.equal(unsafePermissions.status, 400);
    assert.match(unsafeBody.error, /Spot/);
    assert.equal(values.has("bybit-demo"), false);
    bybitResult = null;

    bybitCode = 10004;
    const rejected = await worker.fetch(new Request("https://bot.example/credentials/save", {
      method: "POST",
      headers: { Origin: "https://bot.example", Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ apiKey, apiSecret })
    }), env);
    const rejectedBody = await rejected.json();
    assert.equal(rejected.status, 400);
    assert.match(rejectedBody.error, /10004/);
    assert.equal(values.has("bybit-demo"), false);

    const unauthorized = await worker.fetch(new Request("https://bot.example/credentials/status"), env);
    assert.equal(unauthorized.status, 401);
    console.log("credentials worker OK: HMAC signature, server-time sync, Demo endpoint, encrypted KV, status, removal and 10004 diagnostics");
  } finally {
    global.fetch = originalFetch;
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
