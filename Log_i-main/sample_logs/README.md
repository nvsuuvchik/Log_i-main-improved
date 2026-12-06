# 🧪 Готовые демо-логи для ручной проверки (drag-and-drop)

> **Ответственная:** Настикс (Аналитик)

Перетащите любой из этих файлов в зону загрузки на главной странице ([`../index.html`](../index.html)):

| Файл | Что проверяет | Ожидаемый итог |
|---|---|---|
| [`demo_case_01_db_cascade.log`](demo_case_01_db_cascade.log) | Каскад: ранний шум → `WARN` в `db-pool` → исчерпание пула БД (#9) → `503` в `api-gateway` (#14) | Первопричина `#9`, `db-pool` (не последняя ошибка `#14`!) |
| [`demo_case_02_config_auth.txt`](demo_case_02_config_auth.txt) | Русскоязычный лог: отсутствует `JWT_SIGNING_KEY` в `config-loader` (#5) → `401` → `500` (#8) | Первопричина `#5`, `config-loader` |
| [`demo_case_03_disk_queue.log`](demo_case_03_disk_queue.log) | Формат **JSON Lines**: переполнение диска `ENOSPC` (#5) → падение Kafka → `502` (#8) | Первопричина `#5`, `storage-node` |
| [`demo_case_04_healthy.log`](demo_case_04_healthy.log) | Edge Case: нормальный лог с безобидным `WARN` о deprecation | Статус **«Сбой не обнаружен»** |
| [`demo_case_05_insufficient.txt`](demo_case_05_insufficient.txt) | Edge Case: всего 2 строки с общей ошибкой `500` без контекста | Статус **«Недостаточно данных»** |
| [`demo_case_06_empty.txt`](demo_case_06_empty.txt) | Edge Case: полностью пустой файл (`0 байт`) | Статус **«Недостаточно данных»** |
| [`demo_case_07_healthy_4xx.log`](demo_case_07_healthy_4xx.log) | Edge Case: здоровый лог с клиентскими `400/404/422` и `cache_miss` | Статус **«Сбой не обнаружен»** |

> Реальные файлы организаторов (`case_01.log`, `case_02.txt`, `case_03.log`) и аналитический QA-набор (`analyst_tests/`) лежат в папке [`../case_logs/`](../case_logs/).
