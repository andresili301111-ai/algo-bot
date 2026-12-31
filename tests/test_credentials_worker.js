const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createHmac, generateKeyPairSync, verify: verifySignature } = require("node:crypto");

const source = fs.readFileSync(path.join(__dirname, "../worker.js"), "utf8");
const workerUrl = "data:text/javascript;base64," + Buffer.from(source).toString("base64");

(async () => {
  const { default: worker } = await import(workerUrl);
  const originalFetch = global.fetch;
  const engineConfig = JSON.parse(fs.readFileSync(path.join(__dirname, "../user_data/config.json"), "utf8"));
  assert.equal(engineConfig.trading_mode, "futures", "trading engine must stay futures-only");
  assert.equal(engineConfig.margin_mode, "isolated");
  assert.equal(engineConfig.exchange.name, "bybit");
  assert.equal(engineConfig.exchange.demo_trading, true, "only Demo Trading may be used");
  assert(engineConfig.exchange.pair_whitelist.every(pair => pair.endsWith(":USDT")), "engine pairs must be USDT futures contracts");
  const apiKey = "DemoKey12345";
  const apiSecret = "DemoSecret987654321";
  let bybitCode = 0;
  let bybitResult = null;
  let signatureMode = "HMAC";
  let rsaPublicKey = null;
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
      const signedPayload = timestamp + apiKey + recvWindow;
      const signature = headers.get("X-BAPI-SIGN");
      assert.equal(headers.get("X-BAPI-API-KEY"), apiKey);
      assert.equal(recvWindow, "10000");
      assert.equal(headers.get("X-BAPI-SIGN-TYPE"), "2");
      if (signatureMode === "HMAC") {
        assert.equal(signature, createHmac("sha256", apiSecret).update(signedPayload).digest("hex"));
        assert.equal(signature.length, 64);
      } else {
        assert.equal(verifySignature("RSA-SHA256", Buffer.from(signedPayload), rsaPublicKey, Buffer.from(signature, "base64")), true);
      }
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
    const additionalScopesBody = await unsafePermissions.json();
    assert.equal(unsafePermissions.status, 200, JSON.stringify(additionalScopesBody));
    assert.equal(additionalScopesBody.configured, true);
    assert.equal(additionalScopesBody.futuresTradeAvailable, true);
    assert.deepEqual(additionalScopesBody.permissions.Spot, ["SpotTrade"]);
    assert.equal(values.has("bybit-demo"), true, "valid keys with additional Spot permissions must be accepted");
    assert(!values.get("bybit-demo").includes(apiSecret), "secret remains encrypted when extra scopes are present");
    const removeAdditionalScopes = await worker.fetch(new Request("https://bot.example/credentials/remove", {
      method: "DELETE",
      headers: { Origin: "https://bot.example", Cookie: cookie }
    }), env);
    assert.equal(removeAdditionalScopes.status, 200);
    bybitResult = { readOnly: 1, permissions: { ContractTrade: [], Spot: ["SpotTrade"], Wallet: [] } };
    const readonlyKey = await worker.fetch(new Request("https://bot.example/credentials/save", {
      method: "POST",
      headers: { Origin: "https://bot.example", Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ apiKey, apiSecret })
    }), env);
    const readonlyBody = await readonlyKey.json();
    assert.equal(readonlyKey.status, 200, JSON.stringify(readonlyBody));
    assert.equal(readonlyBody.configured, true);
    assert.equal(readonlyBody.futuresTradeAvailable, false);
    assert.equal(readonlyBody.readOnly, true);
    await worker.fetch(new Request("https://bot.example/credentials/remove", {
      method: "DELETE",
      headers: { Origin: "https://bot.example", Cookie: cookie }
    }), env);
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

    bybitCode = 0;
    const rsaKeys = generateKeyPairSync("rsa", { modulusLength: 2048 });
    rsaPublicKey = rsaKeys.publicKey;
    signatureMode = "RSA";
    for (const rsaPem of [
      rsaKeys.privateKey.export({ type: "pkcs8", format: "pem" }),
      rsaKeys.privateKey.export({ type: "pkcs1", format: "pem" })
    ]) {
      const rsaSave = await worker.fetch(new Request("https://bot.example/credentials/save", {
        method: "POST",
        headers: { Origin: "https://bot.example", Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey, apiSecret: rsaPem })
      }), env);
      assert.equal(rsaSave.status, 200, await rsaSave.clone().text());
      assert.equal(signedRequestChecked, true);
      const rsaRemove = await worker.fetch(new Request("https://bot.example/credentials/remove", {
        method: "DELETE",
        headers: { Origin: "https://bot.example", Cookie: cookie }
      }), env);
      assert.equal(rsaRemove.status, 200);
      assert.equal(values.has("bybit-demo"), false);
    }

    const unauthorized = await worker.fetch(new Request("https://bot.example/credentials/status"), env);
    assert.equal(unauthorized.status, 401);
    console.log("credentials worker OK: HMAC/RSA signatures, server-time sync, Demo endpoint, encrypted KV, arbitrary permission scopes, read-only keys, futures eligibility, status, removal and 10004 diagnostics");
  } finally {
    global.fetch = originalFetch;
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
