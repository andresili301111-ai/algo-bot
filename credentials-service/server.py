"""Private Bybit Demo credential setup endpoint.

This service is reachable only through the password-protected site proxy.
It never returns credentials and never places orders.
"""
from __future__ import annotations

import hmac
import json
import os
import re
import tempfile
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

DATA_DIR = Path("/freqtrade/user_data")
CREDENTIALS_FILE = DATA_DIR / "credentials.json"
FREQTRADE_URL = os.environ.get("FREQTRADE_URL", "http://freqtrade:8080").rstrip("/")
API_USERNAME = os.environ.get("FREQTRADE__API_SERVER__USERNAME", "admin")
API_PASSWORD = os.environ.get("FREQTRADE__API_SERVER__PASSWORD", "")
MAX_BODY = 20000
SERVICE_TOKEN = os.environ.get("CREDENTIALS_SERVICE_TOKEN", "")


def configured_status(path: Path | None = None) -> dict:
    target = path or CREDENTIALS_FILE
    try:
        data = json.loads(target.read_text(encoding="utf-8"))
        exchange = data.get("exchange", {})
        configured = bool(exchange.get("key") and exchange.get("secret"))
    except (OSError, ValueError, AttributeError):
        configured = False
    return {"configured": configured, "exchange": "Bybit Demo"}


def validate_and_store(api_key: str, api_secret: str, path: Path | None = None) -> None:
    if not isinstance(api_key, str) or not isinstance(api_secret, str):
        raise ValueError("Введите оба API-ключа.")
    api_key, api_secret = api_key.strip(), api_secret.strip()
    if not api_key or not api_secret or len(api_key) > 256 or len(api_secret) > 256:
        raise ValueError("Проверьте оба поля API Key и API Secret (максимум 256 символов).")
    if "-----BEGIN" in api_secret or "\n" in api_secret or "\r" in api_secret:
        raise ValueError("Для Freqtrade + CCXT нужен системный HMAC API Secret. RSA PEM Private Key не поддерживается этим подключением.")
    if not re.fullmatch(r"[A-Za-z0-9_-]+", api_key) or not re.fullmatch(r"[A-Za-z0-9_-]+", api_secret):
        raise ValueError("Ключи содержат недопустимые символы. Вставьте значения без пробелов и кавычек.")

    import ccxt

    exchange = ccxt.bybit({
        "apiKey": api_key,
        "secret": api_secret,
        "enableRateLimit": True,
        "timeout": 15000,
        "options": {"defaultType": "swap", "defaultSubType": "linear"},
    })
    try:
        enable_demo = getattr(exchange, "enable_demo_trading", None)
        if not callable(enable_demo):
            raise RuntimeError("Установленная версия CCXT не поддерживает Bybit Demo Trading. Обновите образ Freqtrade/CCXT.")
        enable_demo(True)
        balance = exchange.fetch_balance()
        if not isinstance(balance, dict):
            raise RuntimeError("Bybit Demo вернул некорректный ответ баланса.")
    except ccxt.AuthenticationError as exc:
        message = str(exc)
        code = re.search(r"(?:retCode|ret_code|code)[^0-9]{0,12}(10003|10004|10005|10002)", message, re.I)
        error_code = code.group(1) if code else ""
        if error_code == "10004":
            raise ValueError("Bybit Demo отклонил подпись (10004). Проверьте, что API Key и HMAC API Secret скопированы одной парой именно из Demo Trading. Не используйте ключи Testnet или Live.") from None
        if error_code == "10003":
            raise ValueError("Bybit Demo не распознал API Key (10003). Создайте ключ именно в аккаунте Demo Trading.") from None
        if error_code == "10002":
            raise ValueError("Bybit отклонил временную метку (10002). Проверьте синхронизацию времени сервера и повторите попытку.") from None
        raise ValueError("Bybit отклонил аутентификацию. Проверьте API Key, HMAC API Secret и тип ключа (System-generated).") from None
    except ccxt.PermissionDenied:
        raise ValueError("Bybit отклонил доступ (10005). Проверьте разрешения API-ключа для чтения баланса и торговли Futures.") from None
    except ccxt.RateLimitExceeded:
        raise RuntimeError("Bybit ограничил частоту запросов. Подождите минуту и повторите попытку.") from None
    except ccxt.RequestTimeout:
        raise RuntimeError("Bybit Demo не ответил за 15 секунд. Проверьте соединение и повторите попытку.") from None
    except ccxt.NetworkError:
        raise RuntimeError("Не удалось связаться с Bybit Demo. Проверьте доступность сети и повторите попытку.") from None
    finally:
        close = getattr(exchange, "close", None)
        if callable(close):
            close()

    target = path or CREDENTIALS_FILE
    target.parent.mkdir(parents=True, exist_ok=True)
    payload = json.dumps(
        {"exchange": {"key": api_key, "secret": api_secret}},
        ensure_ascii=False,
        separators=(",", ":"),
    )
    fd, temporary = tempfile.mkstemp(prefix=".credentials-", dir=str(target.parent))
    try:
        os.fchmod(fd, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            handle.write(payload)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary, target)
        os.chmod(target, 0o600)
    finally:
        try:
            if os.path.exists(temporary):
                os.unlink(temporary)
        except OSError:
            pass


def stop_engine() -> None:
    """Stop Freqtrade before deleting the credentials it currently has loaded."""
    try:
        with urllib.request.urlopen(FREQTRADE_URL + "/api/v1/ping", timeout=3):
            pass
    except (OSError, urllib.error.URLError):
        return

    if not API_PASSWORD:
        raise RuntimeError("Freqtrade API password is not configured.")
    login_body = json.dumps({"username": API_USERNAME, "password": API_PASSWORD}).encode()
    login_req = urllib.request.Request(
        FREQTRADE_URL + "/api/v1/token/login",
        data=login_body,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(login_req, timeout=5) as response:
        token = json.loads(response.read().decode()).get("access_token")
    if not token:
        raise RuntimeError("Freqtrade API authentication failed.")
    stop_req = urllib.request.Request(
        FREQTRADE_URL + "/api/v1/stop",
        data=b"",
        headers={"Authorization": "Bearer " + token},
        method="POST",
    )
    with urllib.request.urlopen(stop_req, timeout=15):
        pass


def reload_engine() -> str:
    """Reload Freqtrade if it is already running; otherwise its entrypoint waits for keys."""
    try:
        ping = urllib.request.urlopen(FREQTRADE_URL + "/api/v1/ping", timeout=3)
        ping.close()
    except (OSError, urllib.error.URLError):
        return "starting"

    if not API_PASSWORD:
        return "saved_reload_pending"

    try:
        login_body = json.dumps({"username": API_USERNAME, "password": API_PASSWORD}).encode()
        login_req = urllib.request.Request(
            FREQTRADE_URL + "/api/v1/token/login",
            data=login_body,
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(login_req, timeout=5) as response:
            token = json.loads(response.read().decode()).get("access_token")
        if not token:
            return "saved_reload_pending"
        reload_req = urllib.request.Request(
            FREQTRADE_URL + "/api/v1/reload_config",
            data=b"",
            headers={"Authorization": "Bearer " + token},
            method="POST",
        )
        with urllib.request.urlopen(reload_req, timeout=15):
            return "reloaded"
    except (OSError, ValueError, urllib.error.URLError):
        return "saved_reload_pending"


class Handler(BaseHTTPRequestHandler):
    server_version = "CredentialsService"
    sys_version = ""

    def log_message(self, _format: str, *_args) -> None:
        # Never log request bodies, headers, or credential values.
        return

    def send_json(self, status: int, payload: dict) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def authorized(self) -> bool:
        supplied = self.headers.get("Authorization", "")
        expected = "Bearer " + SERVICE_TOKEN
        return bool(SERVICE_TOKEN) and hmac.compare_digest(supplied, expected)

    def same_origin(self) -> bool:
        origin = self.headers.get("Origin")
        if not origin:
            return True
        parsed = urlparse(origin)
        host = self.headers.get("Host", "")
        return parsed.netloc == host and parsed.scheme in ("http", "https")

    def do_GET(self) -> None:
        if not self.authorized():
            self.send_json(401, {"error": "Unauthorized"})
            return
        if self.path != "/status":
            self.send_json(404, {"error": "Not found"})
            return
        self.send_json(200, configured_status())

    def do_POST(self) -> None:
        if not self.authorized():
            self.send_json(401, {"error": "Unauthorized"})
            return
        if self.path != "/save":
            self.send_json(404, {"error": "Not found"})
            return
        if not self.same_origin():
            self.send_json(403, {"error": "Cross-origin request rejected"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > MAX_BODY:
                raise ValueError("Некорректный размер запроса.")
            payload = json.loads(self.rfile.read(length))
            if not isinstance(payload, dict):
                raise ValueError("Некорректный формат запроса.")
            validate_and_store(payload.get("apiKey"), payload.get("apiSecret"))
            reload_state = reload_engine()
            if reload_state == "reloaded":
                message = "Ключи проверены через Bybit Demo, сохранены и применены торговым движком."
            elif reload_state == "starting":
                message = "Ключи проверены и сохранены. Торговый движок запускается автоматически."
            else:
                message = "Ключи проверены и сохранены, но автоматическую перезагрузку движка подтвердить не удалось. Проверьте пароль Freqtrade API и статус движка."
            self.send_json(200, {
                "ok": True,
                "configured": True,
                "engine": reload_state,
                "message": message,
            })
        except ValueError as exc:
            self.send_json(400, {"error": str(exc)})
        except RuntimeError as exc:
            self.send_json(503, {"error": str(exc)})
        except Exception:
            # Never return request headers, credentials, or raw exchange payloads.
            self.send_json(400, {
                "error": "Bybit Demo не принял ключи. Проверьте пару API Key/HMAC Secret, Demo Trading и разрешение чтения баланса."
            })

    def do_DELETE(self) -> None:
        if not self.authorized():
            self.send_json(401, {"error": "Unauthorized"})
            return
        if self.path != "/remove":
            self.send_json(404, {"error": "Not found"})
            return
        if not self.same_origin():
            self.send_json(403, {"error": "Cross-origin request rejected"})
            return
        try:
            if CREDENTIALS_FILE.exists():
                stop_engine()
                CREDENTIALS_FILE.unlink()
            self.send_json(200, {"ok": True, "configured": False, "message": "Ключи удалены. Торговый движок остановлен и ожидает новое подключение."})
        except Exception:
            self.send_json(503, {
                "error": "Не удалось безопасно остановить торговый движок. Ключи не удалены; сначала проверьте доступность Freqtrade API."
            })


def main() -> None:
    ThreadingHTTPServer(("0.0.0.0", 8090), Handler).serve_forever()


if __name__ == "__main__":
    main()
