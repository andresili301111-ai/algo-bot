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
  let positionRows = [
    { symbol: "BTCUSDT", side: "Buy", size: "0.01", avgPrice: "90000", markPrice: "90100",
      leverage: "100", liqPrice: "89100", unrealisedPnl: "1.00", positionIM: "9", positionMM: "0.1", positionIdx: 0 },
    { symbol: "ETHUSDT", side: "", size: "0", avgPrice: "0", positionIdx: 0 }
  ];
  let orderRows = [];
  let closedPnlRows = [];
  let lastOrderBody = null;
  const orderBodies = [];
  let marketMarkPrice = "102.02";
  let marketCandleStart15 = 0;
  function makeMarketCandles(interval) {
    const duration = Number(interval) * 60000;
    const lastStart = Math.floor(Date.now() / duration) * duration - duration;
    const rows = [];
    for (let i = 0; i < 250; i++) {
      const start = lastStart - (249 - i) * duration;
      const close = 100 + i * 0.008 + (i % 2 ? 0.025 : -0.025);
      const open = i % 2 ? close - 0.015 : close + 0.015;
      rows.push([String(start), String(open), String(Math.max(open, close) + 0.04),
        String(Math.min(open, close) - 0.04), String(close), "100", "10000"]);
    }
    const priorHigh = Math.max(...rows.slice(-21, -1).map(row => Number(row[2])));
    const open = priorHigh + 0.005, close = priorHigh + 0.12;
    rows[249] = [String(lastStart), String(open), String(close + 0.02),
      String(open - 0.02), String(close), "200", "20000"];
    if (String(interval) === "15") marketCandleStart15 = lastStart;
    return rows.reverse();
  }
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
    if (url.hostname === "api.bybit.com") {
      if (url.pathname === "/v5/market/instruments-info") {
        assert.equal(url.searchParams.get("category"), "linear");
        return Response.json({ retCode: 0, result: { list: [{
          leverageFilter: { maxLeverage: "100" },
          lotSizeFilter: { qtyStep: "0.001", minOrderQty: "0.001", minNotionalValue: "5", maxMktOrderQty: "100" },
          priceFilter: { tickSize: "0.01" }
        }] } });
      }
      if (url.pathname === "/v5/market/kline") {
        return Response.json({ retCode: 0, result: { list: makeMarketCandles(url.searchParams.get("interval")) } });
      }
      if (url.pathname === "/v5/market/orderbook") {
        const bids = Array.from({ length: 10 }, (_, i) => [String(102 - i * 0.01), "120"]);
        const asks = Array.from({ length: 10 }, (_, i) => [String(102.02 + i * 0.01), "100"]);
        return Response.json({ retCode: 0, result: { ts: String(Date.now()), b: bids, a: asks } });
      }
      if (url.pathname === "/v5/market/recent-trade") {
        const now = Date.now();
        return Response.json({ retCode: 0, result: { list: [
          { price: "102.01", size: "10", side: "Buy", time: String(now - 1000) },
          { price: "102.01", size: "3", side: "Sell", time: String(now - 2000) }
        ] } });
      }
      if (url.pathname === "/v5/market/tickers") {
        return Response.json({ retCode: 0, result: { list: [{ fundingRate: "0.0001", markPrice: marketMarkPrice }] } });
      }
      if (url.pathname === "/v5/market/risk-limit") {
        return Response.json({ retCode: 0, result: { list: [
          { riskLimitValue: "1000000", maxLeverage: "100", maintenanceMargin: "0.5" }
        ] } });
      }
      throw new Error("Unexpected public Bybit endpoint: " + url.pathname);
    }
    if (url.hostname !== "api-demo.bybit.com") throw new Error("Unexpected upstream: " + url.hostname);
    if (url.pathname === "/v5/market/time") {
      return Response.json({ retCode: 0, time: Date.now() });
    }
    if (url.pathname === "/v5/account/info") {
      return Response.json({ retCode: 0, result: { marginMode: "ISOLATED_MARGIN" } });
    }
    if (url.pathname === "/v5/position/set-leverage") {
      const headers = new Headers(init.headers || {});
      const body = String(init.body || "");
      const payload = headers.get("X-BAPI-TIMESTAMP") + apiKey + headers.get("X-BAPI-RECV-WINDOW") + body;
      assert.equal(headers.get("X-BAPI-SIGN"), createHmac("sha256", apiSecret).update(payload).digest("hex"));
      const requestBody = JSON.parse(body);
      assert.equal(requestBody.category, "linear");
      assert.equal(requestBody.buyLeverage, "100");
      assert.equal(requestBody.sellLeverage, "100");
      return Response.json({ retCode: 0, result: {} });
    }
    if (url.pathname === "/v5/account/wallet-balance") {
      const headers = new Headers(init.headers || {});
      const query = url.search.slice(1);
      const payload = headers.get("X-BAPI-TIMESTAMP") + apiKey + headers.get("X-BAPI-RECV-WINDOW") + query;
      assert.equal(headers.get("X-BAPI-SIGN"), createHmac("sha256", apiSecret).update(payload).digest("hex"));
      assert.equal(url.searchParams.get("accountType"), "UNIFIED");
      assert.equal(url.searchParams.get("coin"), "USDT");
      return Response.json({ retCode: 0, result: { list: [{
        accountType: "UNIFIED", totalEquity: "1250.50", totalAvailableBalance: "1000.25",
        totalInitialMargin: "100.00", totalMaintenanceMargin: "10.00",
        coin: [{ coin: "USDT", walletBalance: "1250.50", availableToWithdraw: "1000.25" }]
      }] } });
    }
    if (url.pathname === "/v5/position/list") {
      const headers = new Headers(init.headers || {});
      const query = url.search.slice(1);
      const payload = headers.get("X-BAPI-TIMESTAMP") + apiKey + headers.get("X-BAPI-RECV-WINDOW") + query;
      assert.equal(headers.get("X-BAPI-SIGN"), createHmac("sha256", apiSecret).update(payload).digest("hex"));
      assert.equal(url.searchParams.get("category"), "linear");
      assert(url.searchParams.get("settleCoin") === "USDT" || ["BTCUSDT", "ETHUSDT"].includes(url.searchParams.get("symbol")));
      return Response.json({ retCode: 0, result: { list: positionRows } });
    }
    if (url.pathname === "/v5/position/closed-pnl") {
      return Response.json({ retCode: 0, result: { list: closedPnlRows, nextPageCursor: "" } });
    }
    if (url.pathname === "/v5/order/realtime") {
      return Response.json({ retCode: 0, result: { list: orderRows.filter(row => row.orderLinkId === url.searchParams.get("orderLinkId")) } });
    }
    if (url.pathname === "/v5/order/create") {
      const headers = new Headers(init.headers || {});
      const body = String(init.body || "");
      const payload = headers.get("X-BAPI-TIMESTAMP") + apiKey + headers.get("X-BAPI-RECV-WINDOW") + body;
      assert.equal(headers.get("X-BAPI-SIGN"), createHmac("sha256", apiSecret).update(payload).digest("hex"));
      lastOrderBody = JSON.parse(body);
      orderBodies.push(lastOrderBody);
      assert.equal(lastOrderBody.category, "linear");
      assert.equal(lastOrderBody.orderType, "Market");
      assert.equal(lastOrderBody.positionIdx, 0);
      assert.equal(lastOrderBody.slippageToleranceType, "Percent");
      assert.equal(lastOrderBody.slippageTolerance, "0.02");
      if (lastOrderBody.reduceOnly === true) {
        assert.equal(lastOrderBody.side, "Sell");
        orderRows.push({ orderId: "demo-close-1", orderLinkId: lastOrderBody.orderLinkId, orderStatus: "Filled" });
        positionRows = [
          { symbol: "BTCUSDT", side: "", size: "0", avgPrice: "0", positionIdx: 0 },
          { symbol: "ETHUSDT", side: "", size: "0", avgPrice: "0", positionIdx: 0 }
        ];
        return Response.json({ retCode: 0, result: { orderId: "demo-close-1", orderLinkId: lastOrderBody.orderLinkId } });
      }
      assert.equal(lastOrderBody.tpslMode, "Full");
      assert.equal(lastOrderBody.slTriggerBy, "MarkPrice");
      assert(Number(lastOrderBody.stopLoss) > 0);
      positionRows = [
        { symbol: "BTCUSDT", side: "Buy", size: lastOrderBody.qty, avgPrice: "102.02", markPrice: marketMarkPrice,
          leverage: "100", liqPrice: "101.50", unrealisedPnl: "0", positionIM: "12.75", positionMM: "0.1",
          positionIdx: 0, stopLoss: lastOrderBody.stopLoss, createdTime: String(Date.now()), positionValue: "1275" },
        { symbol: "ETHUSDT", side: "", size: "0", avgPrice: "0", positionIdx: 0 }
      ];
      orderRows.push({ orderId: "demo-order-1", orderLinkId: lastOrderBody.orderLinkId, orderStatus: "Filled" });
      return Response.json({ retCode: 0, result: { orderId: "demo-order-1", orderLinkId: lastOrderBody.orderLinkId } });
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
    const prematureOrder = await worker.fetch(new Request("https://bot.example/demo/tick", {
      method: "POST",
      headers: { Origin: "https://bot.example", Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ symbol: "BTCUSDT", side: "long", candleStart: Date.now() })
    }), env);
    const prematureBody = await prematureOrder.json();
    assert.equal(prematureOrder.status, 409);
    assert.match(prematureBody.error, /остановлен/i, "orders must be blocked until explicit Start");


    const status = await worker.fetch(new Request("https://bot.example/credentials/status", {
      headers: { Cookie: cookie }
    }), env);
    const statusBody = await status.json();
    assert.equal(status.status, 200);
    assert.equal(statusBody.configured, true);
    assert.equal(statusBody.engineConfigured, true, "the native Worker execution engine is available");
    assert.equal(statusBody.futuresTradeAvailable, true);
    assert.equal(statusBody.withdrawPermission, false);
    assert(!JSON.stringify(statusBody).includes(apiSecret), "status must never return API secret");
    const accountResponse = await worker.fetch(new Request("https://bot.example/demo/account", {
      headers: { Cookie: cookie }
    }), env);
    const accountBody = await accountResponse.json();
    assert.equal(accountResponse.status, 200, JSON.stringify(accountBody));
    assert.equal(accountBody.environment, "BYBIT_DEMO");
    assert.equal(accountBody.totalEquity, "1250.50");
    assert.equal(accountBody.totalAvailableBalance, "1000.25");
    assert(!JSON.stringify(accountBody).includes(apiSecret), "account response must never expose API secret");

    const positionsResponse = await worker.fetch(new Request("https://bot.example/demo/positions", {
      headers: { Cookie: cookie }
    }), env);
    const positionsBody = await positionsResponse.json();
    assert.equal(positionsResponse.status, 200, JSON.stringify(positionsBody));
    assert.equal(positionsBody.environment, "BYBIT_DEMO");
    assert.equal(positionsBody.positions.length, 1, "zero-sized positions must be filtered");
    assert.equal(positionsBody.positions[0].symbol, "BTCUSDT");
    assert(!JSON.stringify(positionsBody).includes(apiSecret), "positions response must never expose API secret");
    const startResponse = await worker.fetch(new Request("https://bot.example/demo/start", {
      method: "POST", headers: { Origin: "https://bot.example", Cookie: cookie }
    }), env);
    const startBody = await startResponse.json();
    assert.equal(startResponse.status, 200, JSON.stringify(startBody));
    assert.equal(startBody.running, true);
    assert.equal(startBody.environment, "BYBIT_DEMO");
    positionRows = [
      { symbol: "BTCUSDT", side: "", size: "0", avgPrice: "0", positionIdx: 0 },
      { symbol: "ETHUSDT", side: "", size: "0", avgPrice: "0", positionIdx: 0 }
    ];
    makeMarketCandles("15");
    const tickResponse = await worker.fetch(new Request("https://bot.example/demo/tick", {
      method: "POST",
      headers: { Origin: "https://bot.example", Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ symbol: "BTCUSDT", side: "long", candleStart: marketCandleStart15 })
    }), env);
    const tickBody = await tickResponse.json();
    assert.equal(tickResponse.status, 200, JSON.stringify(tickBody));
    assert.equal(tickBody.environment, "BYBIT_DEMO");
    assert.equal(tickBody.stopLossVerified, true);
    assert.equal(tickBody.leverage, 100);
    assert.equal(tickBody.orderId, "demo-order-1");
    assert(lastOrderBody && lastOrderBody.stopLoss, "a Demo market order with an attached exchange Stop Loss must be sent");
    assert.equal(orderBodies[0].reduceOnly, undefined);
    const firstHeartbeat = await worker.fetch(new Request("https://bot.example/demo/heartbeat", {
      method: "POST", headers: { Origin: "https://bot.example", Cookie: cookie }
    }), env);
    const firstHeartbeatBody = await firstHeartbeat.json();
    assert.equal(firstHeartbeat.status, 200, JSON.stringify(firstHeartbeatBody));
    assert.equal(firstHeartbeatBody.managed.length, 0, JSON.stringify(firstHeartbeatBody));
    marketMarkPrice = "103.00";
    positionRows[0].markPrice = marketMarkPrice;
    positionRows[0].unrealisedPnl = "12.00";
    const profitHeartbeat = await worker.fetch(new Request("https://bot.example/demo/heartbeat", {
      method: "POST", headers: { Origin: "https://bot.example", Cookie: cookie }
    }), env);
    const profitBody = await profitHeartbeat.json();
    assert.equal(profitHeartbeat.status, 200, JSON.stringify(profitBody));
    assert.equal(profitBody.managed[0].status, "closed");
    assert.equal(profitBody.managed[0].reason, "net_take_profit_after_costs");
    assert.equal(lastOrderBody.reduceOnly, true, "position exits must be reduce-only");
    assert.equal(lastOrderBody.orderType, "Market");
    assert.equal(positionRows[0].size, "0");
    // A profitable external close must not be counted as a stop-loss event.
    let stateForGuard = JSON.parse(values.get("engine-state"));
    stateForGuard.botPositions = { BTCUSDT: { side: "long", createdTime: Date.now() - 60000 } };
    values.set("engine-state", JSON.stringify(stateForGuard));
    closedPnlRows = [{ closedPnl: "12.00" }];
    const idleProfitHeartbeat = await worker.fetch(new Request("https://bot.example/demo/heartbeat", {
      method: "POST", headers: { Origin: "https://bot.example", Cookie: cookie }
    }), env);
    assert.equal(idleProfitHeartbeat.status, 200, await idleProfitHeartbeat.clone().text());
    assert.equal((await idleProfitHeartbeat.json()).running, true);
    assert.equal(JSON.parse(values.get("engine-state")).stopLossEvents?.length || 0, 0);

    // A verified losing close increments the loss guard, but does not stop after one loss.
    stateForGuard = JSON.parse(values.get("engine-state"));
    stateForGuard.botPositions = { BTCUSDT: { side: "long", createdTime: Date.now() - 60000 } };
    values.set("engine-state", JSON.stringify(stateForGuard));
    closedPnlRows = [{ closedPnl: "-1.00" }];
    const oneLossHeartbeat = await worker.fetch(new Request("https://bot.example/demo/heartbeat", {
      method: "POST", headers: { Origin: "https://bot.example", Cookie: cookie }
    }), env);
    assert.equal(oneLossHeartbeat.status, 200, await oneLossHeartbeat.clone().text());
    assert.equal((await oneLossHeartbeat.json()).running, true);
    assert.equal(JSON.parse(values.get("engine-state")).stopLossEvents.length, 1);

    // Daily loss must stop entries even when no bot-owned position remains open.
    closedPnlRows = [{ closedPnl: "-30.00" }];
    const idleLossHeartbeat = await worker.fetch(new Request("https://bot.example/demo/heartbeat", {
      method: "POST", headers: { Origin: "https://bot.example", Cookie: cookie }
    }), env);
    assert.equal(idleLossHeartbeat.status, 200, await idleLossHeartbeat.clone().text());
    assert.equal((await idleLossHeartbeat.json()).running, false);
    assert.equal(JSON.parse(values.get("engine-state")).pauseReason, "daily_loss_limit");

    // Invalid open-position PnL must fail closed even when that position is not bot-owned.
    stateForGuard = JSON.parse(values.get("engine-state"));
    stateForGuard.running = true;
    stateForGuard.lastHeartbeat = Date.now();
    values.set("engine-state", JSON.stringify(stateForGuard));
    closedPnlRows = [];
    positionRows = [{
      symbol: "ETHUSDT", side: "Buy", size: "0.01", avgPrice: "100", markPrice: "99",
      leverage: "100", positionIdx: 0, positionIM: "1", unrealisedPnl: "not-a-number"
    }];
    const invalidPnlHeartbeat = await worker.fetch(new Request("https://bot.example/demo/heartbeat", {
      method: "POST", headers: { Origin: "https://bot.example", Cookie: cookie }
    }), env);
    assert.equal(invalidPnlHeartbeat.status, 200, await invalidPnlHeartbeat.clone().text());
    assert.equal((await invalidPnlHeartbeat.json()).running, false);
    assert.match(JSON.parse(values.get("engine-state")).pauseReason, /daily_pnl_unavailable/);
    positionRows = [
      { symbol: "BTCUSDT", side: "", size: "0", avgPrice: "0", positionIdx: 0 },
      { symbol: "ETHUSDT", side: "", size: "0", avgPrice: "0", positionIdx: 0 }
    ];

    const engineStatus = await worker.fetch(new Request("https://bot.example/demo/status", {
      headers: { Cookie: cookie }
    }), env);
    assert.equal((await engineStatus.json()).running, false);
    const pauseResponse = await worker.fetch(new Request("https://bot.example/demo/pause", {
      method: "POST", headers: { Origin: "https://bot.example", Cookie: cookie }
    }), env);
    assert.equal(pauseResponse.status, 200);
    assert.equal((await pauseResponse.json()).running, false);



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
    bybitResult = { readOnly: 0, permissions: { ContractTrade: ["Order", "Position"], Wallet: ["Withdraw"] } };
    const withdrawSave = await worker.fetch(new Request("https://bot.example/credentials/save", {
      method: "POST",
      headers: { Origin: "https://bot.example", Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ apiKey, apiSecret })
    }), env);
    const withdrawBody = await withdrawSave.json();
    assert.equal(withdrawSave.status, 200);
    assert.equal(withdrawBody.withdrawPermission, true);
    assert.equal(withdrawBody.futuresTradeAvailable, false);
    const blockedStart = await worker.fetch(new Request("https://bot.example/demo/start", {
      method: "POST", headers: { Origin: "https://bot.example", Cookie: cookie }
    }), env);
    assert.equal(blockedStart.status, 409);
    assert.match((await blockedStart.json()).error, /Withdraw/);
    await worker.fetch(new Request("https://bot.example/credentials/remove", {
      method: "DELETE", headers: { Origin: "https://bot.example", Cookie: cookie }
    }), env);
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
    console.log("credentials worker OK: HMAC/RSA signatures, server-time sync, encrypted KV, Demo account/positions signed GET, arbitrary permission scopes, read-only keys, futures eligibility, status, removal and 10004 diagnostics");
  } finally {
    global.fetch = originalFetch;
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
