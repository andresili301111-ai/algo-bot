import json
import os
import sys
import types

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "credentials-service"))
import server


class FakeExchange:
    def __init__(self, config):
        self.config = config
        self.demo = False

    def enable_demo_trading(self, enabled):
        self.demo = enabled

    def fetch_balance(self):
        assert self.demo is True
        return {"USDT": {"free": 100}}

    def close(self):
        pass


def test_credentials_are_validated_and_written_with_private_permissions(tmp_path, monkeypatch):
    monkeypatch.setitem(sys.modules, "ccxt", types.SimpleNamespace(bybit=FakeExchange))
    target = tmp_path / "credentials.json"
    server.validate_and_store("demo_key_123", "demo_secret_456", target)
    data = json.loads(target.read_text())
    assert data == {"exchange": {"key": "demo_key_123", "secret": "demo_secret_456"}}
    assert os.stat(target).st_mode & 0o777 == 0o600
    assert server.configured_status(target)["configured"] is True


def test_invalid_credentials_are_not_written(tmp_path):
    target = tmp_path / "credentials.json"
    try:
        server.validate_and_store("", "secret", target)
    except ValueError:
        pass
    else:
        raise AssertionError("empty API key must be rejected")
    assert not target.exists()


def test_status_never_returns_secret(tmp_path, monkeypatch):
    target = tmp_path / "credentials.json"
    target.write_text(json.dumps({"exchange": {"key": "private-key", "secret": "private-secret"}}))
    result = server.configured_status(target)
    assert result == {"configured": True, "exchange": "Bybit Demo"}
    assert "private-key" not in json.dumps(result)
    assert "private-secret" not in json.dumps(result)
