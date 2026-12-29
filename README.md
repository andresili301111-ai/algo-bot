# algo-bot

Freqtrade + Bybit Demo, одна стратегия TrendStrategy и минимальный Web UI. Проект пока не проходил реальный запуск на VPS или исполнение ордеров в Bybit Demo.

## Требования

- Docker Engine и Docker Compose на VPS.
- Отдельные API key/secret из Bybit Demo Trading.
- API-ключ без права вывода средств.
- Доступ к сайту управления только через SSH-туннель.

## Настройка и запуск

1. Создайте на Bybit отдельные Demo API keys. Не используйте ключи реального аккаунта.
2. Скопируйте `.env.example` в `.env`.
3. Заполните `FREQTRADE__EXCHANGE__KEY`, `FREQTRADE__EXCHANGE__SECRET`, пароль API и JWT secret. Сгенерировать случайные значения можно командой `openssl rand -hex 32`.
4. Запустите `docker compose up -d`.
5. На сервере откройте интерфейс через SSH-туннель: `ssh -L 8080:127.0.0.1:8080 user@server`, затем перейдите на `http://127.0.0.1:8080`.

Каталог `user_data` должен быть доступен контейнеру для записи. Порт интерфейса привязан только к localhost. Не публикуйте его напрямую в интернет.

## Проверки

```bash
python -m pytest -q tests
node tests/test_web.js
docker compose config
docker compose run --rm freqtrade list-strategies --strategy-path user_data/strategies --config user_data/config.json
```

Для загрузки исторических данных и бэктеста используется отдельный конфиг `user_data/backtest.json`:

```bash
docker compose run --rm freqtrade download-data --config user_data/config.json --config user_data/backtest.json --timeframes 15m --timerange 20250101-
docker compose run --rm freqtrade backtesting --config user_data/config.json --config user_data/backtest.json --strategy TrendStrategy --timerange 20250201-
docker compose run --rm freqtrade lookahead-analysis --config user_data/config.json --config user_data/backtest.json --strategy TrendStrategy --timerange 20250201-
```

## Режимы

- `user_data/config.json` запускает Bybit Futures Demo, isolated margin, плечо стратегии ограничено 1x.
- `user_data/spot.json` — отдельная заготовка для Spot. Spot и Futures не запускаются одновременно одним экземпляром.
- Для Spot в стратегии выключен биржевой stoploss. Не запускайте Spot на VPS, пока отдельно не проверена защита открытых позиций при остановке/потере связи.
- `backtest.json` предназначен только для исторического тестирования. Это не режим торговли.

## Управление

- «Пауза входов» вызывает REST `POST /pause`: новые сделки не открываются, существующие позиции продолжают сопровождаться.
- «Аварийно закрыть всё» пытается поставить бота на паузу, затем отдельно отправляет `POST /forceexit` для всех открытых сделок. Даже если пауза завершилась ошибкой, команда закрытия всё равно отправляется. После этого обязательно проверьте позиции в Bybit.
- Кнопка полной остановки процесса убрана из обычного интерфейса: остановленный движок перестанет сопровождать открытые позиции.

## Риск и ограничения

- Лимит дневного убытка использует закрытый PnL за UTC-день и оценочный нереализованный PnL открытых сделок по последней цене тикера.
- Если котировка открытой позиции недоступна, новые входы блокируются.
- Расчёт PnL по последней цене — оценка, а не гарантия цены закрытия; гэпы, комиссии, funding и проскальзывание могут изменить итог.
- Стратегия фиксированная (EMA/RSI/ADX/ATR), ML в проекте нет.
- Параметры риска в `user_data/strategies/risk.py` — текущие программные значения, их нужно проверить до первого Demo запуска.
- Не проверены реальное Demo исполнение, частичные исполнения, восстановление после аварийного рестарта и длительная работа.

## Используемые проекты

- https://github.com/freqtrade/freqtrade — торговый движок и REST API.
- https://github.com/ccxt/ccxt — биржевой API-слой, используемый Freqtrade.
