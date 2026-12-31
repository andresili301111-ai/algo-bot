# algo-bot

## Активная архитектура

Текущая рабочая версия — **Cloudflare Worker + браузерный движок в Safari**. Это не Freqtrade-сервер и не VPS.

- Safari загружает публичные рыночные данные Bybit и вычисляет сигналы для BTCUSDT и ETHUSDT.
- Worker на серверной стороне повторно проверяет сигнал, баланс, позиции, риск, плечо и режим маржи; только Worker подписывает приватные запросы и отправляет ордера.
- Ключи Bybit Demo шифруются AES-GCM и хранятся в Cloudflare KV. Секреты не возвращаются браузеру.
- Разрешён только **Bybit Demo USDT Perpetual Futures**. Live Trading не реализован как разрешённый режим.
- Перед запуском нужны Contract Trade: Order и Position; Withdraw должен быть отключён.
- Стратегия детерминированная, без ML. Никакая LLM не принимает торговые решения.
- Запуск происходит только после нажатия «Запустить». Пауза останавливает новые входы; биржевые Stop Loss продолжают действовать.
- Safari может приостановить вкладку в фоне или при блокировке экрана. Поэтому эта архитектура **не гарантирует работу 24/7**.

Параметры действующего Worker: 100x без автоматического снижения плеча, isolated margin, One-Way mode, риск до 0.5% equity на сделку, дневной лимит 2%, совокупная маржа до 50% equity, максимум две позиции. Если обязательная проверка не проходит, вход блокируется.

## Запуск и подключение

1. Откройте [Algo Bot](https://algo-bot-site.fernjs44.workers.dev).
2. Войдите через пароль доступа сайта.
3. Создайте API Key и API Secret именно в Bybit Demo Trading.
4. Введите ключи на сайте. Не отправляйте их в чат и не добавляйте в Git.
5. Убедитесь, что интерфейс подтвердил доступ к Futures Demo и отсутствие Withdraw.
6. Нажмите «Запустить». До этого момента Worker не должен размещать новые ордера.

Рабочий Worker: `algo-bot-site`, конфигурация в `wrangler.toml`. GitHub Actions сначала выполняет CI; деплой на Cloudflare запускается после успешного CI на `main`. Для деплоя нужен GitHub Actions secret `CLOUDFLARE_API_TOKEN`; workflow использует `wrangler deploy --keep-vars`, чтобы сохранить удалённые секреты.

## Граница проверки

CI проверяет синтаксис, Python/JavaScript тесты, сценарии Worker с подменёнными ответами Bybit и совместимость legacy Freqtrade-стратегии. Это **не** означает, что пользовательские ключи проверены, что на аккаунте уже выставлялись реальные Demo-ордера или что стратегия прибыльна. Реальное исполнение на Bybit Demo, частичные исполнения, рестарт Safari и длительная работа требуют отдельной проверки.

## Legacy Freqtrade runtime

Каталоги `user_data/`, `credentials-service/`, `web/`, `docker/` и `docker-compose.yml` содержат старую альтернативную серверную реализацию. Она не является частью текущего Cloudflare/Safari торгового контура. Все Docker-сервисы помещены в профиль `legacy-freqtrade`; обычная команда `docker compose up` их не запускает.

**Не запускайте legacy Freqtrade параллельно с браузерным Worker-движком на одном Bybit Demo аккаунте:** это два независимых контура исполнения, которые могут открыть конкурирующие позиции. Если нужно отдельно исследовать старую реализацию, запускайте её осознанно с `--profile legacy-freqtrade` и на отдельном Demo аккаунте.

## Legacy Freqtrade: математические модули

- Trend & Momentum: EMA20/50/200, ADX, RSI, ROC и составные trend/momentum scores.
- False-breakout filter: закрытие за предыдущим 20-свечным диапазоном, подтверждение объёмом, положением закрытия и размером тела свечи.
- Volatility filter: ATR и ATR% с ограничениями для 100x.
- Liquidity filter: максимальный спред и глубина первых уровней стакана.
- Direction confirmation: три последовательных L2-снимка стакана, Order Book Imbalance, microprice и Order Flow Imbalance; свежесть данных обязательна, устойчивые крупные встречные заявки блокируют вход.
- Aggressive trade flow: доля покупок/продаж по публичным исполнениям в текущей свече должна подтверждать Long/Short. Если публичные сделки или стакан недоступны, новый вход запрещён.
- Adaptive ATR stop: стоп на основе 1.5 ATR, ограниченный допустимым движением цены.
- Take Profit / PnL: оценка gross/net PnL, обеих комиссий, проскальзывания и резерва funding.
- Position sizing: расчёт залога от риска, плеча, расстояния до стопа и доступного лимита маржи.
- Liquidation guard: перед входом выбирается Bybit risk tier по номиналу, берётся его maintenance-margin rate и рассчитывается buffered liquidation boundary.
- Leverage gate: 100x обязательно; меньший max leverage или ошибка загрузки risk tiers блокирует вход.
- Duplicate/API protection: одна позиция на пару; ошибка котировки, стакана, funding/risk-tier или расчёта блокирует новый вход. Жизненным циклом ордеров, повторными запросами и сверкой состояния управляет только Freqtrade.

## Проверки

```bash
python -m pytest -q tests
node tests/test_web.js
node tests/test_browser_engine.js
docker compose config
docker compose --profile legacy-freqtrade run --rm freqtrade list-strategies --strategy-path user_data/strategies --config user_data/config.json
```

Для загрузки исторических данных и бэктеста используется отдельный конфиг `user_data/backtest.json`:

```bash
docker compose --profile legacy-freqtrade run --rm freqtrade download-data --config user_data/config.json --config user_data/backtest.json --timeframes 15m --timerange 20250101- --dl-trades
docker compose --profile legacy-freqtrade run --rm freqtrade backtesting --config user_data/config.json --config user_data/backtest.json --strategy TrendStrategy --timerange 20250201-
docker compose --profile legacy-freqtrade run --rm freqtrade lookahead-analysis --config user_data/config.json --config user_data/backtest.json --strategy TrendStrategy --timerange 20250201-
```

## Legacy Freqtrade: режимы и управление

- `user_data/config.json` запускает Bybit Futures Demo, isolated margin, строгое плечо 100x и сбор публичных сделок для фильтра потока агрессивных покупок/продаж.
- Orderflow processing в Freqtrade — экспериментальная функция: она использует сырые публичные сделки, увеличивает время старта и потребление памяти. Исторический тест с этим фильтром требует загрузки trade data через `download-data --dl-trades`.
- `user_data/spot.json` — отдельная незавершённая заготовка для Spot. Spot и Futures не запускаются одновременно одним экземпляром.
- `backtest.json` предназначен только для исторического тестирования. Это не режим торговли.
- «Пауза входов» вызывает REST `POST /pause`: новые сделки не открываются, существующие позиции продолжают сопровождаться.
- «Аварийно закрыть всё» пытается поставить бота на паузу, затем отдельно отправляет `POST /forceexit` для всех открытых сделок. Даже если пауза завершилась ошибкой, команда закрытия всё равно отправляется. После этого обязательно проверьте позиции в Bybit.
- Кнопка полной остановки процесса убрана из обычного интерфейса: остановленный движок перестанет сопровождать открытые позиции.

## Legacy Freqtrade: важные ограничения

- Bybit Demo использует биржевую тестовую среду; это не подтверждает реальное исполнение на live-счёте.
- Проверка ключей запрашивает баланс Bybit Demo, но не может надёжно подтвердить все права API-ключа. Перед сохранением вручную убедитесь, что торговые права включены, а вывод средств отключён.
- Расчёт ликвидации до входа — оценка по maintenance-margin tier и буферу Freqtrade. После открытия биржевая liquidation price и фактические стоп-ордера имеют приоритет.
- Funding rate меняется. Стратегия обновляет его периодически; если данные недоступны, применяется консервативный резерв.
- Оценка PnL не является гарантией цены исполнения: гэпы, задержка, частичные исполнения, funding и проскальзывание могут увеличить итог.
- Стоп-лосс не гарантирует максимальный убыток при резком движении или сбое биржи/сети.
- 100x чрезвычайно рискованно. До отдельной проверки на Bybit Demo не переводите систему на реальные средства.
- Order-book imbalance и trade-flow — фильтры подтверждения, а не самостоятельный прогноз цены; короткоживущие и снятые заявки могут давать ложные сигналы.
- Не проверены реальное Demo исполнение, фактическое принятие 100x для обеих пар, частичные исполнения, рестарт с открытой позицией и длительная работа. Новые order-flow фильтры также требуют отдельной проверки на Bybit Demo и исторических данных.

## Legacy Freqtrade: используемые проекты

- https://github.com/freqtrade/freqtrade — единственный торговый движок и владелец ордеров/состояния.
- https://github.com/ccxt/ccxt — биржевой API-слой, используемый Freqtrade.


## Cloudflare deployment

- `worker.js` is the Worker entry point; browser assets are embedded from `browser-engine/`.
- The Worker uses the `DEMO_CREDENTIALS` KV namespace and the `CREDENTIALS_ENCRYPTION_KEY`, `APP_ACCESS_PASSWORD`, and `APP_SESSION_SECRET` secrets.
- GitHub Actions deploys only after successful CI on `main`. `wrangler deploy --keep-vars` preserves remote secret bindings.
- `CLOUDFLARE_API_TOKEN` must be configured as a GitHub Actions secret with permission to deploy Workers.
- The current browser runtime does not require `BOT_API_URL`, `CREDENTIALS_API_URL`, Docker, or a VPS.
