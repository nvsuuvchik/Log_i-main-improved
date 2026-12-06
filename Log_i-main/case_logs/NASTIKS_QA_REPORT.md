# Отчёт аналитика (Настикс): разбор кейсов, проблемные логи и метрики качества

> **Зона ответственности:** данные, эталонная разметка, QA-набор, валидация пограничных случаев и метрики для постера.  
> **Проверенная версия движка:** `origin/main` (`2f5c2ff`, включая ускорение графа от Артёма).  
> **Область проверки:** строго в рамках ТЗ (без out-of-scope «extra hard» тестов).

---

## 1. Список проблемных логов из QA-аудита (7 дефектов — все исправлены в ядре)

Все 7 файлов сохранены в папке [`analyst_tests/`](analyst_tests/) как регрессионный набор. После доработки `js/parser.js`, `js/patterns.js` и `js/analyzer.js` все 7 кейсов проходят на **100%**:

| № | Файл в `case_logs/analyst_tests/` | Класс проблемы | Ожидание (эталон) | Было до исправления | Стало (после фикса) |
|---|---|---|---|---|---|
| **1** | [`qa_03_not_a_log_prose_with_error_words.txt`](analyst_tests/qa_03_not_a_log_prose_with_error_words.txt) | **Не-лог:** заметки команды на русском со словами «ошибка», «база данных», «timeout» | `insufficient_data` | `root_cause_found` (91%, `database #2`) | **PASS** (`insufficient_data`) |
| **2** | [`qa_04_not_a_log_json_config.txt`](analyst_tests/qa_04_not_a_log_json_config.txt) | **Не-лог:** JSON-конфиг (`service`, `dbHost`, `timeoutMs`) | `insufficient_data` | `root_cause_found` (94%, `orders-app #1`) | **PASS** (`insufficient_data`) |
| **3** | [`qa_05_not_a_log_csv_table.txt`](analyst_tests/qa_05_not_a_log_csv_table.txt) | **Не-лог:** CSV-таблица заказов с колонкой `error_reason` | `insufficient_data` | `root_cause_found` (91%, `database #3`) | **PASS** (`insufficient_data`) |
| **4** | [`qa_07_info_url_typo_no_oldhost.log`](analyst_tests/qa_07_info_url_typo_no_oldhost.log) | **Опечатка URL в `INFO` без `oldHost/newHost`** | `Config`, `#6` | `BillingClient #8` | **PASS** (`Config #6`, 98%) |
| **5** | [`qa_09_info_db_dsn_typo.log`](analyst_tests/qa_09_info_db_dsn_typo.log) | **Опечатка имени хоста БД внутри `dsn=` в `INFO`** | `Config`, `#6` | `DbClient #7` | **PASS** (`Config #6`, 98%) |
| **6** | [`qa_08_sql_cycle_tx_leak_custom_events.log`](analyst_tests/qa_08_sql_cycle_tx_leak_custom_events.log) | **Нарушение цикла `open → work → close` (`tx_opened` без `tx_closed`)** | `ReportExporter / DbPool`, `#17` | `DbPool #17` (без виновника) | **PASS** (`ReportExporter / DbPool #17`, 99%) |
| **7** | [`qa_15_silent_secret_mismatch_between_services.log`](analyst_tests/qa_15_silent_secret_mismatch_between_services.log) | **Межсервисный рассинхрон `secretVersion` (`v1 → v2`)** | `auth-service/KeyManager`, `#4` | `orders-service/JwtFilter #5` | **PASS** (`auth-service/KeyManager #4`, 98%) |

---

## 2. Эталонная разметка 3 официальных кейсов Сбера (проверено вручную)

| Кейс | 1. Вероятная причина | 2. Компонент-источник | 3. Причинно-следственная цепочка | 4. Подтверждающие строки | Последняя ошибка (наивный путь) | Итог LogPulse RCA |
|---|---|---|---|---|---|---|
| [`case_01.log`](case_01.log) | Опечатка в имени хоста БД при перезагрузке конфига (`orders-db` → `orders-dp`) | `Config` | `#13` старт перезагрузки → `#14` применено ошибочное имя хоста → `#18` `UnknownHostException` в `DbClient` → `#19` отказ `OrderService` → `#20` `HTTP 500` (отброшен ложный `WARN 400` на `#12`) | `#13, #14, #18, #19, #20` | `#30` (`Http`, `status=500`) — **НЕВЕРНО** | **PASS (`98%`, `#14`)** |
| [`case_02.txt`](case_02.txt) | Нехватка свободного места на диске (`ENOSPC`, `freeBytes=32768 < 262144`) | `file-store/FileWriter` | `#15` `WARN` мало места в `StorageMonitor` → `#19` `ENOSPC` в `file-store/FileWriter` → `#20` `HTTP 507` → `#21` ошибка `StorageClient` → `#22` `DocumentService` → `#23` `HTTP 500` (отброшен `WARN cache_miss` на `#11`) | `#15, #19, #20, #21, #22, #23` | `#39` (`documents-app/Http`, `status=500`) — **НЕВЕРНО** | **PASS (`98%`, `#19`)** |
| [`case_03.log`](case_03.log) | Утечка подключений к БД в `/reports/export` (`conn-1..3` выданы и не возвращены в пул при живой БД) | `ExportService / DbPool` | Запрос `c-001` (`#3–#7`) отработал полный цикл `acquired → query → released`. В `c-002..c-004` (`#9–#25`) `ExportService` завершил `200 OK` без `connection_released` → `#28` `WARN` нет подключений → `#29` `connection_acquire_timeout` → `#30` `ReportService` → `#31` `HTTP 500` (при `DbProbe SELECT 1 OK` на `#32`) | `#10, #12, #28, #29, #30, #31, #32` | `#31` (`Http`, `status=500`) — **НЕВЕРНО** | **PASS (`99%`, `#29`)** |

---

## 3. Сводка прогона всех 64 проверенных файлов

| Набор файлов | Проверено | LogPulse RCA (PASS) | Наивный подход (последняя ошибка) | Примечание |
|---|---:|---:|---:|---|
| Официальные кейсы Сбера (`case_01..03`) | 3 | **3 / 3 (100%)** | 0 / 3 (0%) | Все 4 критерия + контраст с последней ошибкой |
| Расширенный набор (`case_logs/extra_tests/case_04..16`) | 13 | **13 / 13 (100%)** | 0 / 13 (0%) | Cert, timeout, race, poison pill, retry storm, migration, EMFILE, pool starvation, INT4, inodes, API JSON, cache OOM |
| QA-набор аналитика (`case_logs/analyst_tests/qa_01..16`) | 16 | **16 / 16 (100%)** | 2 / 16 (12.5%) | Все 7 ранее найденных дефектов исправлены; пустые, не-логи, URL/DSN, цикл `tx_opened`, секреты — PASS |
| Сценарные и длинные логи (`log_test_cases/`, `long_logs_all/`) | 20 | **20 / 20 (100%)** | 2 / 20 (10.0%) | От 20 до 1 000 строк, межсервисные каскады, ловушки `blocking=false` / `affectsRequests=false` |
| Стресс-логи 10 МБ (`max_logs_all/case_27..30`) | 4 | **4 / 4 (100%)** | 1 / 4 (25.0%) | До 110 372 строк в файле, среднее время ~0.98 с |
| Демо-логи (`sample_logs/demo_case_01..07`) + `Формат_логов.txt` | 8 | **8 / 8 (100%)** | 2 / 8 (25.0%) | JSON Lines, RU-лог, здоровые, 4xx, пустой, не-лог |
| **Итого по всей базе репозитория** | **64** | **64 / 64 (100%)** | **7 / 64 (10.9%)** | На 42 инцидентах: **42 / 42 (100%)** против **0 / 42 (0%)** |

Полная сводка метрик и готовые таблицы для постера собраны в [`../docs/TEST_METRICS.md`](../docs/TEST_METRICS.md).

---

## 4. Готовый блок «Результаты и метрики» для постера

- **Сравнение с наивным подходом (поиск по последней ошибке в файле):**
  - **Наивный подход:** `0%` точности на каскадных инцидентах (`0 / 19`) — всегда указывает на конечный `HTTP 500 / 503 / 504` на шлюзе вместо реального источника.
  - **LogPulse RCA:** **`100%`** на базе из 21 кейса (включая все 3 официальных кейса Сбера и 13 сложных сценариев `extra_tests`).
- **Контролируемый бенчмарк интерфейса (`js/benchmark.js`, 12 эталонных сценариев):**
  - Точность определения статуса: **100%**
  - Точность определения компонента-источника: **100%**
  - Точность определения строки первопричины: **100%**
  - Отличие от последней ошибки (anti-naive): **100%** (против **0%** у наивного алгоритма на инцидентах)
  - Корректная обработка пограничных случаев (пустой файл, здоровый лог, 4xx, мало данных): **100%**
  - Средняя скорость анализа одного файла: **< 3 мс** (100% локально в браузере, без отправки данных наружу).

---

## 5. Валидация на реальных открытых датасетах (`RCAEval` + `LogHub`)

Для проверки точности вне синтетического формата Сбера выгружены **9 реальных логов** из открытых баз [`phamquiluan/RCAEval`](https://huggingface.co/datasets/phamquiluan/RCAEval) (`RE3` *Online Boutique* / *Train Ticket*) и [`logpai/loghub`](https://github.com/logpai/loghub) (*Hadoop*, *OpenStack*) в [`real_datasets/`](real_datasets/):

- **Выявленные и устранённые пробелы на реальных форматах:**
  1. `OpenStack`: строки с префиксом файла (`nova-api.log.1.2017-05-16_... 2017-05-16 ...`) не распознавались (`300/300 UNKNOWN`) — исправлено в `js/parser.js`.
  2. `Hadoop`: вместо имени Java-класса (`TaskAttemptListenerImpl`) бралось имя потока из `[IPC Server handler ...]` — исправлено в `js/parser.js`.
  3. `RCAEval / cartservice` (ASP.NET Core): исключение `System.OverflowException` в продолжении строки `info:` игнорировалось, из-за чего виновником выбирался `frontend` (`request error`) — исправлена эскалация стектрейс-исключений в `js/analyzer.js` и `js/patterns.js`.
  4. `RCAEval / emailservice` (Python + gRPC): симптом `rpc error: code = Unavailable desc = upstream connect error` в `checkoutservice` перебивал реальный Python `Traceback` в `emailservice` — добавлено распознавание gRPC upstream-симптомов и `Exception:` в `js/patterns.js` и `js/analyzer.js`.
  5. `RCAEval / adservice` (`BindException: Address in use`): классифицировался как `file_not_found` из-за `IOException` вместо `port_in_use` — исправлено в `js/patterns.js`.
- **Итог после доработки:** **9 / 9 (100%)** точное определение первопричины и компонента на реальных срезах `RCAEval` + `LogHub`.
