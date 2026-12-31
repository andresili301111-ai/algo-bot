"use strict";
(() => {
  const form = document.getElementById("credentials-form");
  const keyInput = document.getElementById("api-key");
  const secretInput = document.getElementById("api-secret");
  const status = document.getElementById("credentials-state");
  const submit = document.getElementById("credentials-submit");
  const remove = document.getElementById("remove-credentials");
  const toggle = document.getElementById("toggle-secret");
  const output = document.getElementById("output") || document.getElementById("out");
  const engineState = document.getElementById("engine-state");

  const show = value => {
    if (output) output.textContent = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  };

  async function readResponse(response) {
    const raw = await response.text();
    let data;
    try { data = raw ? JSON.parse(raw) : {}; }
    catch { data = { error: raw || "Сервер вернул некорректный ответ." }; }
    if (!response.ok) throw new Error(data.error || data.detail || data.message || ("HTTP " + response.status));
    return data;
  }

  async function refreshCredentialsStatus() {
    try {
      const response = await fetch("/credentials/status", {
        cache: "no-store",
        credentials: "same-origin",
        signal: AbortSignal.timeout(10000)
      });
      const data = await readResponse(response);
      status.textContent = data.configured
        ? (data.withdrawPermission
          ? "Ключ сохранён, но торговля заблокирована: отключите разрешение Withdraw."
          : data.futuresTradeAvailable
            ? "Ключ Bybit Demo проверен · разрешение на Futures Demo подтверждено"
            : "Ключ действителен, но нужны Contract Trade: Order и Position.")
        : (data.error || "Bybit Demo Futures ещё не подключён");
      if (remove) remove.hidden = !data.configured;
    } catch (error) {
      status.textContent = error.name === "TimeoutError"
        ? "Проверка статуса Bybit Demo превысила 10 секунд. Повторите попытку."
        : (error.message || "Не удалось проверить подключение");
      if (remove) remove.hidden = true;
    }
  }

  if (toggle) toggle.addEventListener("click", () => {
    const visible = secretInput.style.webkitTextSecurity === "none";
    secretInput.style.webkitTextSecurity = visible ? "disc" : "none";
    toggle.textContent = visible ? "Показать Secret" : "Скрыть Secret";
  });

  if (remove) remove.addEventListener("click", async () => {
    if (!confirm("Удалить сохранённые зашифрованные ключи Bybit Demo?")) return;
    remove.disabled = true;
    status.textContent = "Удаляем ключи…";
    try {
      const response = await fetch("/credentials/remove", {
        method: "DELETE", cache: "no-store", credentials: "same-origin",
        signal: AbortSignal.timeout(10000)
      });
      const result = await readResponse(response);
      status.textContent = "Ключи Bybit Demo удалены";
      await refreshCredentialsStatus();
    } catch (error) {
      status.textContent = error.message;
    } finally {
      remove.disabled = false;
    }
  });

  document.addEventListener("submit", async event => {
    if (!event.target || event.target.id !== "credentials-form") return;
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    status.textContent = "Проверяем ключи через Bybit Demo Futures…";
    try {
      const response = await fetch("/credentials/save", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", "Accept": "application/json" },
        cache: "no-store",
        signal: AbortSignal.timeout(25000),
        body: JSON.stringify({ apiKey: keyInput.value.trim(), apiSecret: secretInput.value.trim() })
      });
      const result = await readResponse(response);
      keyInput.value = "";
      secretInput.value = "";
      status.textContent = result.message + (result.engineConfigured
        ? " Торговый движок подключён."
        : " Важно: торговый движок пока не подключён.");
      await refreshCredentialsStatus();
    } catch (error) {
      status.textContent = error.name === "TimeoutError"
        ? "Проверка Bybit Demo заняла больше 25 секунд. Ключи не сохранены — проверьте соединение и повторите."
        : (error.message || "Ошибка подключения к Bybit Demo Futures");
    } finally {
      submit.disabled = false;
    }
  });

  async function demoRequest(path, method = "GET", body) {
    const response = await fetch("/demo/" + path, {
      method, cache: "no-store", credentials: "same-origin",
      headers: { "Accept": "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30000)
    });
    const raw = await response.text();
    let data;
    try { data = raw ? JSON.parse(raw) : {}; } catch { data = { error: raw }; }
    if (!response.ok) throw new Error(data.error || ("HTTP " + response.status));
    return data;
  }

  async function refreshEngineState() {
    if (!engineState) return;
    try {
      const [account, engine] = await Promise.all([demoRequest("account"), demoRequest("status")]);
      engineState.textContent = "Bybit Demo · USDT equity: " +
        (account.totalEquity ?? "н/д") + " · доступно: " +
        (account.totalAvailableBalance ?? "н/д") + " USDT · " +
        (engine.running
          ? (window.isTradingEnabled && window.isTradingEnabled()
            ? "ТОРГОВЛЯ ЗАПУЩЕНА"
            : "Нажмите «Запустить», чтобы возобновить цикл в этой вкладке")
          : "ПАУЗА");
    } catch (error) {
      engineState.textContent = error.message;
    }
  }

  async function runEngineButton(button) {
    const action = button.dataset.engineAction;
    const view = button.dataset.engineView;
    button.disabled = true;
    try {
      if (action === "start") {
        const result = await demoRequest("start", "POST");
        if (window.setTradingEnabled) window.setTradingEnabled(true);
        show({ message: "Bybit Demo Futures запущен. Серверная проверка пройдена.", ...result });
        if (window.triggerTradingScan) window.triggerTradingScan();
      } else if (action === "pause") {
        const result = await demoRequest("pause", "POST");
        if (window.setTradingEnabled) window.setTradingEnabled(false);
        show(result);
      } else if (action === "panic") {
        show("Аварийное закрытие отключено: защитные стопы на бирже остаются активными. Для остановки новых входов нажмите «Пауза».");
      } else if (view === "balance") {
        show(await demoRequest("account"));
      } else if (view === "status") {
        show(await demoRequest("positions"));
      } else if (view) {
        show("Этот раздел пока не подключён.");
      }
      await refreshEngineState();
    } catch (error) {
      show("Не удалось получить данные Bybit Demo: " + error.message);
      await refreshEngineState();
    } finally {
      button.disabled = false;
    }
  }

  document.addEventListener("click", event => {
    const button = event.target.closest("button[data-engine-action],button[data-engine-view]");
    if (button) {
      event.preventDefault();
      if (!button.disabled) runEngineButton(button);
    }
  });

  refreshCredentialsStatus();
  refreshEngineState();
})();
