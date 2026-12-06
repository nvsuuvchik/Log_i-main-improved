# 📥 Файлы кейсов (официальные Сбера + расширенный и аналитический наборы)

> **Ответственные:** Настикс (Аналитик — эталоны, QA-набор, метрики) + Артём (Engine)

### Аналитический отчёт и список проблемных логов:
- **[`NASTIKS_QA_REPORT.md`](NASTIKS_QA_REPORT.md)** — ручная эталонная разметка 3 кейсов Сбера, **список из 7 логов, на которых движок сейчас ошибается**, сводка по 37 тестам и таблица «Наивный подход vs LogPulse RCA» для постера.

### Официальные кейсы организаторов:
- [`case_01.log`](case_01.log) — `orders-app`: опечатка в имени хоста БД в `Config` (`orders-db` → `orders-dp`) → `UnknownHostException` → `HTTP 500`
- [`case_02.txt`](case_02.txt) — `file-store` + `documents-app`: нехватка места на диске (`ENOSPC`) → `507` → `HTTP 500`
- [`case_03.log`](case_03.log) — `reports-app`: утечка подключений БД в `/reports/export` (`conn-1..3` не возвращены) → исчерпание `DbPool` (при живой БД)
- [`Формат_логов.txt`](Формат_логов.txt) — спецификация формата логов от организаторов

### Расширенный тестовый набор (`extra_tests/`):
- `case_04test.txt` — истёкший сертификат подписи токенов при отключённой авто-ротации (`autoRotate=false`)
- `case_05test.txt` — некорректное снижение таймаута в `Config` (`5000 → 50 мс`) → `SocketTimeoutException`
- `case_06test.txt` — состояние гонки (Race Condition) остатков `SKU-100` → отрицательный остаток `-1` → блокировка `503`
- `case_07test.txt` — `OutOfMemoryError` на крупном изображении + зацикливание очереди (`poison pill`)
- `case_08test.txt` — шторм повторных запросов (`Retry Storm`, `backoffMs=0`) → перегрузка `reco-engine`
- `case_09test.txt` — ломающая миграция БД (`RENAME COLUMN phone TO mobile`) → `column 'phone' does not exist`
- `case_10test.txt` — исчерпание файловых дескрипторов / сокетов (`EMFILE: Too many open files`)
- `case_11test.txt`, `case_12test.txt` — голодание/deadlock общего пула потоков (`Future.get` в том же пуле)
- `case_13test.txt` — переполнение 32-битного счётчика `INT4` (`integer out of range`, `sqlState=22003`)
- `case_14test.txt` — исчерпание `inodes` (`freeInodes=0`) при `48.5 ГБ` свободного места на диске
- `case_15test.txt` — изменение контракта API партнёра → `MismatchedInputException` при разборе JSON
- `case_16test.txt` — `OutOfMemoryError` из-за безлимитного локального кеша без TTL (`maxEntries=unlimited`, `ttlSec=none`)

### QA-набор аналитика (`analyst_tests/` — 16 проверок):
- `qa_01`–`qa_02` — пустой файл (`0 байт`) и пробелы
- `qa_03`–`qa_05` — **не-логи** (заметки со словами «ошибка/timeout», JSON-конфиг, CSV-таблица) — *сейчас выявлены как ложные срабатывания движка!*
- `qa_06`, `qa_12` — 1 строка и только внешние симптомы `500/502`
- `qa_07`, `qa_09` — опечатка URL и DSN в `INFO` без полей `oldHost/newHost` — *выявлен пробел детектора!*
- `qa_08` — утечка цикла `tx_opened` без `tx_closed` — *выявлен пробел детектора!*
- `qa_10`, `qa_11` — здоровые логи (только `INFO` и клиентские `400/404/422`)
- `qa_13` — поздняя фоновая ловушка (`affectsRequests=false`) после реального каскада
- `qa_14`, `qa_16` — устаревший DNS-кеш после failover и 3-сервисный каскад задержек
- `qa_15` — межсервисный рассинхрон `secretVersion` (`v1 → v2`) — *выявлен пробел детектора!*

### Реальные открытые базы логов (`real_datasets/` — RCAEval + LogHub):
Извлечены из открытых бенчмарков микросервисных сбоев **`phamquiluan/RCAEval`** (набор `RE3`: *Online Boutique* и *Train Ticket*) и распределённых логов **`logpai/loghub`** (*Hadoop*, *OpenStack*):
- `rcaeval_ob_adservice_npe.log` — Java `NullPointerException` в `adservice` → сбои в `frontend`
- `rcaeval_ob_adservice_port_in_use.log` — `BindException: Address in use` на порту `15000` в `adservice` (`port_in_use`)
- `rcaeval_ob_cartservice_overflow.log` — ASP.NET Core `info:` со стектрейсом `System.OverflowException` в `cartservice` → `request error` в `frontend`
- `rcaeval_ob_emailservice_attr_error.log`, `_type_error.log`, `_not_impl.log` — Python `Traceback` в `emailservice` → каскадные `rpc error: code = Unavailable` в `checkoutservice`
- `rcaeval_tt_route_javaagent.log` — сбой запуска JVM-агента `/tmp/opentelemetry-javaagent.jar` в `ts-route-service` (*Train Ticket*)
- `loghub_hadoop_noroute_slice.log` — `NoRouteToHostException` в `TaskAttemptListenerImpl` (формат `[thread] pkg.ClassName:`)
- `loghub_openstack_nova_slice.log` — штатный лог `nova-api` с префиксом имени файла (0 `UNKNOWN`, `no_failure`)
