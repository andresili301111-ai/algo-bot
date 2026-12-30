# algo-bot

Freqtrade + Bybit Futures Demo, одна стратегия TrendStrategy и минимальный Web UI. Проект не должен подключаться к реальному торговому аккаунту.

## Требования

- Docker Engine и Docker Compose на VPS.
- Отдельные API key/secret из Bybit Demo Trading.
- API-ключ с правами чтения и торговли, без права вывода средств.
- Доступ к сайту управления только через парольную защиту сайта / приватный туннель.

## Текущая конфигурация

- Биржа: Bybit Demo.
- Рынок: USDT Perpetual Futures, BTCUSDT и ETHUSDT.
- Маржа: isolated.
- Плечо: строго 100x; если биржа не подтверждает 100x для пары/уровня позиции, вход запрещён.
- ML: пока отсутствует; сигналы формируются детерминированными правилами.
- Максимальный общий бюджет маржи: 50% equity по всем открытым позициям.
- Отдельный риск-лимит: 0.5% equity на сделку по оценке стопа и расходов; дневной лимит 2%.
- Одновременно: максимум две позиции, не более одной на пару.

50% — это верхний предел общего выделенного залога, а не требование потратить все 50% в каждой сделке. Размер позиции дополнительно уменьшается так, чтобы расчётный убыток до стопа, комиссии, проскальзывание и резерв funding укладывались в отдельный лимит риска. При маленьком балансе или слишком большом минимальном ордере бот пропустит сделку.

## Настройка и запуск

1. Создайте отдельные API keys именно в Bybit Demo Trading. Не используйте ключи реального аккаунта.
2. В настройках ключа включите чтение и торговые разрешения, отключите вывод средств. Ограничьте ключ IP-адресом VPS, если Bybit позволяет это для Demo.
3. Скопируйте `.env.example` в `.env` и заполните пароль Freqtrade API и случайный JWT secret. Сгенерировать JWT secret можно командой `openssl rand -hex 32`.
4. Запустите `docker compose up -d`.
5. Откройте защищённый сайт и перейдите на `/browser-engine/`. Введите API Key и API Secret и нажмите «Проверить и сохранить ключи».
6. Сервер проверит доступ к Bybit Demo через запрос баланса, сохранит приватную конфигурацию `user_data/credentials.json` с правами файла 0600 и запустит Freqtrade либо перезагрузит его конфигурацию.
7. Проверяйте, что сайт остаётся за парольной защитой. Порт интерфейса привязан только к localhost; не публикуйте его напрямую в интернет.

Ключи не передаются в Git и не возвращаются браузеру. Файл `user_data/credentials.json` исключён из Git и защищён правами 0600. Это защита на уровне файловой системы сервера, а не шифрование файла на диске. Сервис проверки не размещает ордера; он только проверяет доступ к балансу Bybit Demo.

Пока ключи не введены, контейнер Freqtrade ждёт приватную конфигурацию и не запускает торговый процесс. При повторном сохранении ключей работающий движок получает команду `reload_config`.

Каталог `user_data` должен быть доступен контейнерам для записи. Не удаляйте `user_data/credentials.json`, пока движок работает.

## Математические модули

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
docker compose run --rm freqtrade list-strategies --strategy-path user_data/strategies --config user_data/config.json
```

Для загрузки исторических данных и бэктеста используется отдельный конфиг `user_data/backtest.json`:

```bash
docker compose run --rm freqtrade download-data --config user_data/config.json --config user_data/backtest.json --timeframes 15m --timerange 20250101- --dl-trades
docker compose run --rm freqtrade backtesting --config user_data/config.json --config user_data/backtest.json --strategy TrendStrategy --timerange 20250201-
docker compose run --rm freqtrade lookahead-analysis --config user_data/config.json --config user_data/backtest.json --strategy TrendStrategy --timerange 20250201-
```

## Режимы и управление

- `user_data/config.json` запускает Bybit Futures Demo, isolated margin, строгое плечо 100x и сбор публичных сделок для фильтра потока агрессивных покупок/продаж.
- Orderflow processing в Freqtrade — экспериментальная функция: она использует сырые публичные сделки, увеличивает время старта и потребление памяти. Исторический тест с этим фильтром требует загрузки trade data через `download-data --dl-trades`.
- `user_data/spot.json` — отдельная незавершённая заготовка для Spot. Spot и Futures не запускаются одновременно одним экземпляром.
- `backtest.json` предназначен только для исторического тестирования. Это не режим торговли.
- «Пауза входов» вызывает REST `POST /pause`: новые сделки не открываются, существующие позиции продолжают сопровождаться.
- «Аварийно закрыть всё» пытается поставить бота на паузу, затем отдельно отправляет `POST /forceexit` для всех открытых сделок. Даже если пауза завершилась ошибкой, команда закрытия всё равно отправляется. После этого обязательно проверьте позиции в Bybit.
- Кнопка полной остановки процесса убрана из обычного интерфейса: остановленный движок перестанет сопровождать открытые позиции.

## Важные ограничения

- Bybit Demo использует биржевую тестовую среду; это не подтверждает реальное исполнение на live-счёте.
- Проверка ключей запрашивает баланс Bybit Demo, но не может надёжно подтвердить все права API-ключа. Перед сохранением вручную убедитесь, что торговые права включены, а вывод средств отключён.
- Расчёт ликвидации до входа — оценка по maintenance-margin tier и буферу Freqtrade. После открытия биржевая liquidation price и фактические стоп-ордера имеют приоритет.
- Funding rate меняется. Стратегия обновляет его периодически; если данные недоступны, применяется консервативный резерв.
- Оценка PnL не является гарантией цены исполнения: гэпы, задержка, частичные исполнения, funding и проскальзывание могут увеличить итог.
- Стоп-лосс не гарантирует максимальный убыток при резком движении или сбое биржи/сети.
- 100x чрезвычайно рискованно. До отдельной проверки на Bybit Demo не переводите систему на реальные средства.
- Order-book imbalance и trade-flow — фильтры подтверждения, а не самостоятельный прогноз цены; короткоживущие и снятые заявки могут давать ложные сигналы.
- Не проверены реальное Demo исполнение, фактическое принятие 100x для обеих пар, частичные исполнения, рестарт с открытой позицией и длительная работа. Новые order-flow фильтры также требуют отдельной проверки на Bybit Demo и исторических данных.

## Используемые проекты

- https://github.com/freqtrade/freqtrade — единственный торговый движок и владелец ордеров/состояния.
- https://github.com/ccxt/ccxt — биржевой API-слой, используемый Freqtrade.


## Cloudflare deployment

- `worker.js` is the source for the existing `algo-bot-site` Worker. The embedded browser-engine files are refreshed from `browser-engine/` in this repository.
- GitHub Actions deploys the Worker only after the `CI` workflow succeeds on `main`. The workflow can also be started manually.
- Add the repository Actions secret `CLOUDFLARE_API_TOKEN` with Cloudflare Workers Scripts Edit permission. The account ID and Worker name are already in `wrangler.toml`.
- `--keep-vars` preserves existing remote secret bindings during deployment.
- To enable Bybit credential saving, the Worker variable `CREDENTIALS_API_URL` must point to the private HTTPS origin for the credentials service. The Freqtrade engine separately requires `BOT_API_URL`.
- The Docker services are not hosted by Cloudflare Workers. They need a persistent VPS and must be deployed separately before the credential form and trading API can work.
