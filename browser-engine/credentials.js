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
        ? (data.engineConfigured
          ? "Ключ Bybit Demo проверен и сохранён · торговый движок подключён"
          : "Ключ Bybit Demo проверен и сохранён · торговый движок пока не подключён")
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

  async function engineRequest(path, method = "GET", body) {
    const response = await fetch("/api/v1/" + path, {
      method,
      cache: "no-store",
      headers: body === undefined ? {} : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const raw = await response.text();
    let data;
    try { data = raw ? JSON.parse(raw) : {}; } catch { data = { detail: raw }; }
    if (!response.ok) {
      const message = data.error || data.detail || data.message || ("HTTP " + response.status);
      if (response.status === 503 && /not connected/i.test(String(message))) {
        throw new Error("Торговый движок не подключён к сайту (BOT_API_URL не настроен).");
      }
      if (response.status === 401) throw new Error("Торговый движок отклонил запрос: требуется настроить авторизацию API.");
      throw new Error(String(message));
    }
    return data;
  }

  async function refreshEngineState() {
    if (!engineState) return;
    try {
      const config = await engineRequest("show_config");
      engineState.textContent = "Движок подключён · состояние: " + (config.state || "неизвестно") +
        " · режим: " + (config.trading_mode || "неизвестен") +
        " · Demo: " + (config.demo_trading ? "да" : "не подтверждён");
    } catch (error) {
      engineState.textContent = error.message;
    }
  }

  async function runEngineButton(button) {
    const action = button.dataset.engineAction;
    const view = button.dataset.engineView;
    if (action === "panic" && !confirm("Поставить бота на паузу и отправить команду закрытия всех открытых позиций по рынку?")) return;
    button.disabled = true;
    try {
      if (action === "start") show(await engineRequest("start", "POST"));
      else if (action === "pause") show(await engineRequest("pause", "POST"));
      else if (action === "panic") {
        let pauseResult, exitResult, pauseError, exitError;
        try { pauseResult = await engineRequest("pause", "POST"); } catch (error) { pauseError = error.message; }
        try { exitResult = await engineRequest("forceexit", "POST", { tradeid: "all", ordertype: "market" }); } catch (error) { exitError = error.message; }
        show({ pause: pauseError || pauseResult, force_exit: exitError || exitResult,
          reminder: "Проверьте фактические позиции в Bybit Demo." });
      } else if (view) show(await engineRequest(view));
      await refreshEngineState();
    } catch (error) {
      show("Не удалось выполнить запрос: " + error.message);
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
