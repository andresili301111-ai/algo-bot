"use strict";
(() => {
  const form = document.getElementById("credentials-form");
  const keyInput = document.getElementById("api-key");
  const secretInput = document.getElementById("api-secret");
  const status = document.getElementById("credentials-state");
  const submit = document.getElementById("credentials-submit");

  async function refreshCredentialsStatus() {
    try {
      const response = await fetch("/credentials/status", { cache: "no-store" });
      if (!response.ok) throw new Error("status unavailable");
      const data = await response.json();
      status.textContent = data.configured
        ? "Bybit Demo Futures подключён · ключи зашифрованы на сервере"
        : "Bybit Demo Futures ещё не подключён";
    } catch (_) {
      status.textContent = "Не удалось проверить подключение";
    }
  }

  document.addEventListener("submit", async event => {
    if (!event.target || event.target.id !== "credentials-form") return;
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    status.textContent = "Проверяем ключи через Bybit Demo Futures…";
    try {
      const response = await fetch("/credentials/save", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ apiKey: keyInput.value, apiSecret: secretInput.value })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Не удалось сохранить ключи.");
      keyInput.value = "";
      secretInput.value = "";
      status.textContent = result.message;
    } catch (error) {
      status.textContent = error.message || "Ошибка подключения к Bybit Demo Futures";
    } finally {
      submit.disabled = false;
    }
  });

  refreshCredentialsStatus();
})();
