/**
 * LogRCA — Official Sber Cases, Curated Complex Tests & Edge-Case Benchmark Suite
 * Зона ответственности в команде: Настикс (Аналитик)
 *
 * Первые 3 кнопки — официальные синтетические кейсы организаторов:
 *   case_01.log, case_02.txt, case_03.log
 * Далее — 3 сложных тестовых сценария из набора case_04..16test и 2 обязательных Edge Case
 * («лог без сбоя» и «недостаточно данных»).
 */
(function (global) {
  'use strict';

  const root = (global.LogRCA = global.LogRCA || {});

  const DEMO_CASES = [
    {
      id: 'sber_case_01',
      fileName: 'case_01.log',
      badge: 'Кейс Сбера · #1',
      title: 'Кейс 1: Опечатка хоста БД в Config → UnknownHostException → HTTP 500',
      description: 'Официальный кейс 1: в Config применено неверное имя хоста orders-dp.demo.example (вместо orders-db), плюс ловушка WARN Validation 400.',
      expected: {
        status: 'root_cause_found',
        ruleId: 'config_bad_host',
        component: 'Config',
        rootCauseLine: 14,
        mustDifferFromLastError: true
      },
      content: [
        '2026-11-18T09:00:00.200Z INFO  service=orders-app component=Startup traceId=- event=application_started message="Приложение запущено" version="1.0"',
        '2026-11-18T09:00:00.400Z INFO  service=orders-app component=DbClient traceId=- event=db_connected message="Подключение к базе данных установлено" host="orders-db.demo.example" port=5432',
        '2026-11-18T09:00:00.600Z INFO  service=orders-app component=Http traceId=a-001 event=request_started message="Получен запрос" method="POST" path="/orders"',
        '2026-11-18T09:00:00.800Z INFO  service=orders-app component=DbClient traceId=a-001 event=query_completed message="Заявка сохранена в базе данных" durationMs=12',
        '2026-11-18T09:00:01.000Z INFO  service=orders-app component=Http traceId=a-001 event=request_completed message="Запрос обработан" status=201',
        '2026-11-18T09:00:01.200Z INFO  service=orders-app component=Http traceId=a-002 event=request_started message="Получен запрос" method="POST" path="/orders"',
        '2026-11-18T09:00:01.400Z INFO  service=orders-app component=DbClient traceId=a-002 event=query_completed message="Заявка сохранена в базе данных" durationMs=12',
        '2026-11-18T09:00:01.600Z INFO  service=orders-app component=Http traceId=a-002 event=request_completed message="Запрос обработан" status=201',
        '2026-11-18T09:00:01.800Z INFO  service=orders-app component=Http traceId=a-003 event=request_started message="Получен запрос" method="POST" path="/orders"',
        '2026-11-18T09:00:02.000Z INFO  service=orders-app component=DbClient traceId=a-003 event=query_completed message="Заявка сохранена в базе данных" durationMs=12',
        '2026-11-18T09:00:02.200Z INFO  service=orders-app component=Http traceId=a-003 event=request_completed message="Запрос обработан" status=201',
        '2026-11-18T09:00:02.400Z WARN  service=orders-app component=Validation traceId=a-004 event=request_rejected message="В запросе отсутствует обязательное поле" field="customerId" status=400',
        '2026-11-18T09:00:02.600Z INFO  service=orders-app component=Config traceId=- event=config_reload_started message="Начато обновление настроек"',
        '2026-11-18T09:00:02.800Z INFO  service=orders-app component=Config traceId=- event=config_applied message="Применены настройки подключения к базе данных" oldHost="orders-db.demo.example" newHost="orders-dp.demo.example" port=5432',
        '2026-11-18T09:00:03.000Z INFO  service=orders-app component=DbClient traceId=- event=old_connection_closed message="Предыдущее подключение закрыто для применения настроек"',
        '2026-11-18T09:00:03.200Z INFO  service=orders-app component=Http traceId=a-005 event=request_started message="Получен запрос" method="POST" path="/orders"',
        '2026-11-18T09:00:03.400Z INFO  service=orders-app component=DbClient traceId=a-005 event=connection_attempt message="Попытка подключиться к базе данных" host="orders-dp.demo.example" attempt=1',
        '2026-11-18T09:00:03.600Z ERROR service=orders-app component=DbClient traceId=a-005 event=name_resolution_failed message="Имя узла не найдено: IP-адрес получить не удалось" host="orders-dp.demo.example" exception="UnknownHostException"',
        '2026-11-18T09:00:03.800Z ERROR service=orders-app component=OrderService traceId=a-005 event=order_save_failed message="Не удалось сохранить заявку: подключение к базе данных не установлено"',
        '2026-11-18T09:00:04.000Z ERROR service=orders-app component=Http traceId=a-005 event=request_completed message="Внутренняя ошибка обработки запроса" status=500',
        '2026-11-18T09:00:04.200Z INFO  service=orders-app component=Http traceId=a-006 event=request_started message="Получен запрос" method="POST" path="/orders"',
        '2026-11-18T09:00:04.400Z INFO  service=orders-app component=DbClient traceId=a-006 event=connection_attempt message="Попытка подключиться к базе данных" host="orders-dp.demo.example" attempt=1',
        '2026-11-18T09:00:04.600Z ERROR service=orders-app component=DbClient traceId=a-006 event=name_resolution_failed message="Имя узла не найдено: IP-адрес получить не удалось" host="orders-dp.demo.example" exception="UnknownHostException"',
        '2026-11-18T09:00:04.800Z ERROR service=orders-app component=OrderService traceId=a-006 event=order_save_failed message="Не удалось сохранить заявку: подключение к базе данных не установлено"',
        '2026-11-18T09:00:05.000Z ERROR service=orders-app component=Http traceId=a-006 event=request_completed message="Внутренняя ошибка обработки запроса" status=500',
        '2026-11-18T09:00:05.200Z INFO  service=orders-app component=Http traceId=a-007 event=request_started message="Получен запрос" method="POST" path="/orders"',
        '2026-11-18T09:00:05.400Z INFO  service=orders-app component=DbClient traceId=a-007 event=connection_attempt message="Попытка подключиться к базе данных" host="orders-dp.demo.example" attempt=1',
        '2026-11-18T09:00:05.600Z ERROR service=orders-app component=DbClient traceId=a-007 event=name_resolution_failed message="Имя узла не найдено: IP-адрес получить не удалось" host="orders-dp.demo.example" exception="UnknownHostException"',
        '2026-11-18T09:00:05.800Z ERROR service=orders-app component=OrderService traceId=a-007 event=order_save_failed message="Не удалось сохранить заявку: подключение к базе данных не установлено"',
        '2026-11-18T09:00:06.000Z ERROR service=orders-app component=Http traceId=a-007 event=request_completed message="Внутренняя ошибка обработки запроса" status=500',
        '2026-11-18T09:00:06.200Z INFO  service=orders-app component=Http traceId=a-008 event=request_completed message="Страница состояния приложения доступна" method="GET" path="/health" status=200',
        '2026-11-18T09:00:06.400Z INFO  service=orders-app component=Heartbeat traceId=- event=application_running message="Процесс приложения продолжает работать"'
      ].join('\n')
    },
    {
      id: 'sber_case_02',
      fileName: 'case_02.txt',
      badge: 'Кейс Сбера · #2',
      title: 'Кейс 2: Переполнение диска (ENOSPC) в file-store → 507 → HTTP 500',
      description: 'Официальный кейс 2: два сервиса (file-store и documents-app), каскад от нехватки места на диске до HTTP 500, ловушка cache_miss.',
      expected: {
        status: 'root_cause_found',
        ruleId: 'disk_full',
        component: 'file-store/FileWriter',
        rootCauseLine: 19,
        mustDifferFromLastError: true
      },
      content: [
        '2026-11-18T10:00:00.200Z INFO  service=documents-app component=Startup traceId=- event=application_started message="Приложение запущено" version="1.0"',
        '2026-11-18T10:00:00.400Z INFO  service=file-store component=StorageMonitor traceId=- event=storage_state message="Состояние диска для хранения документов" volume="/var/demo/documents" totalBytes=10485760 freeBytes=1572864',
        '2026-11-18T10:00:00.600Z INFO  service=documents-app component=Http traceId=b-001 event=request_started message="Получен запрос на создание документа" path="/documents"',
        '2026-11-18T10:00:00.800Z INFO  service=documents-app component=DocumentService traceId=b-001 event=document_rendered message="Содержимое документа сформировано" bytes=524288',
        '2026-11-18T10:00:01.000Z INFO  service=file-store component=FileWriter traceId=b-001 event=file_saved message="Документ записан на диск" bytes=524288',
        '2026-11-18T10:00:01.200Z INFO  service=documents-app component=Http traceId=b-001 event=request_completed message="Документ создан" status=201',
        '2026-11-18T10:00:01.400Z INFO  service=documents-app component=Http traceId=b-002 event=request_started message="Получен запрос на создание документа" path="/documents"',
        '2026-11-18T10:00:01.600Z INFO  service=documents-app component=DocumentService traceId=b-002 event=document_rendered message="Содержимое документа сформировано" bytes=524288',
        '2026-11-18T10:00:01.800Z INFO  service=file-store component=FileWriter traceId=b-002 event=file_saved message="Документ записан на диск" bytes=524288',
        '2026-11-18T10:00:02.000Z INFO  service=documents-app component=Http traceId=b-002 event=request_completed message="Документ создан" status=201',
        '2026-11-18T10:00:02.200Z WARN  service=documents-app component=TemplateCache traceId=- event=cache_miss message="Шаблон отсутствует в кеше; чтение из локальных ресурсов"',
        '2026-11-18T10:00:02.400Z INFO  service=documents-app component=TemplateCache traceId=- event=template_loaded message="Шаблон успешно загружен"',
        '2026-11-18T10:00:02.600Z INFO  service=file-store component=Cleanup traceId=- event=cleanup_completed message="Проверены временные файлы" deletedFiles=0 freedBytes=0',
        '2026-11-18T10:00:02.800Z INFO  service=file-store component=BackgroundWriter traceId=- event=archive_saved message="Сохранён служебный архив" bytes=491520',
        '2026-11-18T10:00:03.000Z WARN  service=file-store component=StorageMonitor traceId=- event=storage_state message="На диске осталось мало свободного места" volume="/var/demo/documents" totalBytes=10485760 freeBytes=32768',
        '2026-11-18T10:00:03.200Z INFO  service=documents-app component=Http traceId=b-003 event=request_started message="Получен запрос на создание документа" path="/documents"',
        '2026-11-18T10:00:03.400Z INFO  service=documents-app component=DocumentService traceId=b-003 event=document_rendered message="Содержимое документа сформировано" bytes=262144',
        '2026-11-18T10:00:03.600Z INFO  service=file-store component=FileWriter traceId=b-003 event=write_started message="Начата запись документа" requestedBytes=262144 freeBytes=32768 volume="/var/demo/documents"',
        '2026-11-18T10:00:03.800Z ERROR service=file-store component=FileWriter traceId=b-003 event=file_write_failed message="No space left on device: недостаточно места на диске" code="ENOSPC" volume="/var/demo/documents"',
        '2026-11-18T10:00:04.000Z ERROR service=file-store component=Http traceId=b-003 event=request_completed message="Файл не сохранён" status=507',
        '2026-11-18T10:00:04.200Z ERROR service=documents-app component=StorageClient traceId=b-003 event=storage_request_failed message="Сервис хранения вернул ошибку" dependency="file-store" dependencyStatus=507',
        '2026-11-18T10:00:04.400Z ERROR service=documents-app component=DocumentService traceId=b-003 event=document_create_failed message="Не удалось создать документ: файл не сохранён"',
        '2026-11-18T10:00:04.600Z ERROR service=documents-app component=Http traceId=b-003 event=request_completed message="Ошибка создания документа" status=500',
        '2026-11-18T10:00:04.800Z INFO  service=documents-app component=Http traceId=b-004 event=request_started message="Получен запрос на создание документа" path="/documents"',
        '2026-11-18T10:00:05.000Z INFO  service=documents-app component=DocumentService traceId=b-004 event=document_rendered message="Содержимое документа сформировано" bytes=262144',
        '2026-11-18T10:00:05.200Z INFO  service=file-store component=FileWriter traceId=b-004 event=write_started message="Начата запись документа" requestedBytes=262144 freeBytes=32768 volume="/var/demo/documents"',
        '2026-11-18T10:00:05.400Z ERROR service=file-store component=FileWriter traceId=b-004 event=file_write_failed message="No space left on device: недостаточно места на диске" code="ENOSPC" volume="/var/demo/documents"',
        '2026-11-18T10:00:05.600Z ERROR service=file-store component=Http traceId=b-004 event=request_completed message="Файл не сохранён" status=507',
        '2026-11-18T10:00:05.800Z ERROR service=documents-app component=StorageClient traceId=b-004 event=storage_request_failed message="Сервис хранения вернул ошибку" dependency="file-store" dependencyStatus=507',
        '2026-11-18T10:00:06.000Z ERROR service=documents-app component=DocumentService traceId=b-004 event=document_create_failed message="Не удалось создать документ: файл не сохранён"',
        '2026-11-18T10:00:06.200Z ERROR service=documents-app component=Http traceId=b-004 event=request_completed message="Ошибка создания документа" status=500',
        '2026-11-18T10:00:06.400Z INFO  service=documents-app component=Http traceId=b-005 event=request_started message="Получен запрос на создание документа" path="/documents"',
        '2026-11-18T10:00:06.600Z INFO  service=documents-app component=DocumentService traceId=b-005 event=document_rendered message="Содержимое документа сформировано" bytes=262144',
        '2026-11-18T10:00:06.800Z INFO  service=file-store component=FileWriter traceId=b-005 event=write_started message="Начата запись документа" requestedBytes=262144 freeBytes=32768 volume="/var/demo/documents"',
        '2026-11-18T10:00:07.000Z ERROR service=file-store component=FileWriter traceId=b-005 event=file_write_failed message="No space left on device: недостаточно места на диске" code="ENOSPC" volume="/var/demo/documents"',
        '2026-11-18T10:00:07.200Z ERROR service=file-store component=Http traceId=b-005 event=request_completed message="Файл не сохранён" status=507',
        '2026-11-18T10:00:07.400Z ERROR service=documents-app component=StorageClient traceId=b-005 event=storage_request_failed message="Сервис хранения вернул ошибку" dependency="file-store" dependencyStatus=507',
        '2026-11-18T10:00:07.600Z ERROR service=documents-app component=DocumentService traceId=b-005 event=document_create_failed message="Не удалось создать документ: файл не сохранён"',
        '2026-11-18T10:00:07.800Z ERROR service=documents-app component=Http traceId=b-005 event=request_completed message="Ошибка создания документа" status=500',
        '2026-11-18T10:00:08.000Z INFO  service=documents-app component=Http traceId=b-006 event=request_completed message="Каталог шаблонов получен" method="GET" path="/templates" status=200',
        '2026-11-18T10:00:08.200Z INFO  service=file-store component=StorageMonitor traceId=- event=storage_state message="Повторная проверка состояния диска" volume="/var/demo/documents" totalBytes=10485760 freeBytes=32768'
      ].join('\n')
    },
    {
      id: 'sber_case_03',
      fileName: 'case_03.log',
      badge: 'Кейс Сбера · #3',
      title: 'Кейс 3: Утечка подключений БД в /reports/export → исчерпание DbPool',
      description: 'Официальный кейс 3: ExportService не возвращает conn-1..3 в пул, БД при этом жива (DbProbe SELECT 1).',
      expected: {
        status: 'root_cause_found',
        ruleId: 'db_connection_leak',
        component: 'ExportService / DbPool',
        rootCauseLine: 29,
        mustDifferFromLastError: true
      },
      content: [
        '2026-11-18T11:00:00.200Z INFO  service=reports-app component=Startup traceId=- event=application_started message="Приложение запущено" version="1.0"',
        '2026-11-18T11:00:00.400Z INFO  service=reports-app component=DbPool traceId=- event=pool_created message="Создан пул подключений к базе данных" maxConnections=3 active=0 idle=3',
        '2026-11-18T11:00:00.600Z INFO  service=reports-app component=Http traceId=c-001 event=request_started message="Получен запрос" path="/reports"',
        '2026-11-18T11:00:00.800Z INFO  service=reports-app component=DbPool traceId=c-001 event=connection_acquired message="Подключение выдано обработчику запроса" connectionId="conn-1" active=1 idle=2',
        '2026-11-18T11:00:01.000Z INFO  service=reports-app component=DbClient traceId=c-001 event=query_completed message="Список отчётов прочитан" durationMs=9',
        '2026-11-18T11:00:01.200Z INFO  service=reports-app component=DbPool traceId=c-001 event=connection_released message="Подключение возвращено в пул" connectionId="conn-1" active=0 idle=3',
        '2026-11-18T11:00:01.400Z INFO  service=reports-app component=Http traceId=c-001 event=request_completed message="Запрос обработан" status=200',
        '2026-11-18T11:00:01.600Z INFO  service=reports-app component=Config traceId=- event=config_applied message="Изменён уровень детализации журнала" setting="logLevel" oldValue="INFO" newValue="DEBUG"',
        '2026-11-18T11:00:01.800Z INFO  service=reports-app component=Http traceId=c-002 event=request_started message="Получен запрос" path="/reports/export"',
        '2026-11-18T11:00:02.000Z INFO  service=reports-app component=DbPool traceId=c-002 event=connection_acquired message="Подключение выдано обработчику запроса" connectionId="conn-1" active=1 idle=2',
        '2026-11-18T11:00:02.200Z INFO  service=reports-app component=DbClient traceId=c-002 event=query_completed message="Данные отчёта прочитаны" durationMs=10',
        '2026-11-18T11:00:02.400Z INFO  service=reports-app component=ExportService traceId=c-002 event=export_completed message="Экспорт сформирован и передан клиенту" bytes=2048',
        '2026-11-18T11:00:02.600Z INFO  service=reports-app component=Http traceId=c-002 event=request_completed message="Запрос полностью завершён" path="/reports/export" status=200',
        '2026-11-18T11:00:02.800Z INFO  service=reports-app component=DbPool traceId=- event=pool_state message="Состояние пула после завершения запроса" active=1 idle=2 maxConnections=3',
        '2026-11-18T11:00:03.000Z INFO  service=reports-app component=Http traceId=c-003 event=request_started message="Получен запрос" path="/reports/export"',
        '2026-11-18T11:00:03.200Z INFO  service=reports-app component=DbPool traceId=c-003 event=connection_acquired message="Подключение выдано обработчику запроса" connectionId="conn-2" active=2 idle=1',
        '2026-11-18T11:00:03.400Z INFO  service=reports-app component=DbClient traceId=c-003 event=query_completed message="Данные отчёта прочитаны" durationMs=10',
        '2026-11-18T11:00:03.600Z INFO  service=reports-app component=ExportService traceId=c-003 event=export_completed message="Экспорт сформирован и передан клиенту" bytes=2048',
        '2026-11-18T11:00:03.800Z INFO  service=reports-app component=Http traceId=c-003 event=request_completed message="Запрос полностью завершён" path="/reports/export" status=200',
        '2026-11-18T11:00:04.000Z INFO  service=reports-app component=DbPool traceId=- event=pool_state message="Состояние пула после завершения запроса" active=2 idle=1 maxConnections=3',
        '2026-11-18T11:00:04.200Z INFO  service=reports-app component=Http traceId=c-004 event=request_started message="Получен запрос" path="/reports/export"',
        '2026-11-18T11:00:04.400Z INFO  service=reports-app component=DbPool traceId=c-004 event=connection_acquired message="Подключение выдано обработчику запроса" connectionId="conn-3" active=3 idle=0',
        '2026-11-18T11:00:04.600Z INFO  service=reports-app component=DbClient traceId=c-004 event=query_completed message="Данные отчёта прочитаны" durationMs=10',
        '2026-11-18T11:00:04.800Z INFO  service=reports-app component=ExportService traceId=c-004 event=export_completed message="Экспорт сформирован и передан клиенту" bytes=2048',
        '2026-11-18T11:00:05.000Z INFO  service=reports-app component=Http traceId=c-004 event=request_completed message="Запрос полностью завершён" path="/reports/export" status=200',
        '2026-11-18T11:00:05.200Z INFO  service=reports-app component=DbPool traceId=- event=pool_state message="Состояние пула после завершения запроса" active=3 idle=0 maxConnections=3',
        '2026-11-18T11:00:05.400Z INFO  service=reports-app component=Http traceId=c-005 event=request_started message="Получен запрос" path="/reports"',
        '2026-11-18T11:00:05.600Z WARN  service=reports-app component=DbPool traceId=c-005 event=waiting_for_connection message="Свободных подключений нет, запрос ожидает" active=3 idle=0 maxConnections=3',
        '2026-11-18T11:00:08.600Z ERROR service=reports-app component=DbPool traceId=c-005 event=connection_acquire_timeout message="Время ожидания свободного подключения истекло" timeoutMs=3000 active=3 idle=0',
        '2026-11-18T11:00:08.800Z ERROR service=reports-app component=ReportService traceId=c-005 event=report_load_failed message="Не удалось получить список отчётов: подключение не получено"',
        '2026-11-18T11:00:09.000Z ERROR service=reports-app component=Http traceId=c-005 event=request_completed message="Внутренняя ошибка обработки запроса" status=500',
        '2026-11-18T11:00:09.200Z INFO  service=reports-app component=DbProbe traceId=- event=independent_db_check message="Отдельная проверка вне пула: база данных доступна, SELECT 1 выполнен" durationMs=7',
        '2026-11-18T11:00:09.400Z INFO  service=reports-app component=Http traceId=c-006 event=request_completed message="Статическая страница состояния доступна" path="/health" status=200',
        '2026-11-18T11:00:09.600Z WARN  service=reports-app component=DbPool traceId=- event=pool_state message="Свободных подключений по-прежнему нет" active=3 idle=0 maxConnections=3'
      ].join('\n')
    },
    {
      id: 'test_case_06_race',
      fileName: 'case_06test.txt',
      badge: 'Тест · Race Condition',
      title: 'Тест 6: Состояние гонки остатков (SKU-100 → -1) → блокировка 503',
      description: 'Два параллельных запроса списали последний товар; аудит обнаружил отрицательный остаток и заблокировал сервис.',
      expected: {
        status: 'root_cause_found',
        ruleId: 'race_condition_integrity',
        component: 'StockService / DbClient',
        rootCauseLine: 13,
        mustDifferFromLastError: true
      },
      content: [
        '2026-11-18T14:00:00.100Z INFO  service=inventory-service component=Startup traceId=- event=application_started message="Сервис управления остатками запущен" version="1.8"',
        '2026-11-18T14:00:00.300Z INFO  service=inventory-service component=RedisCache traceId=- event=cache_connected message="Подключение к кешу остатков установлено" host="redis-inv.demo.example"',
        '2026-11-18T14:00:00.500Z INFO  service=inventory-service component=Http traceId=f-001 event=request_started message="Запрос на резервирование товара" path="/reserve" sku="SKU-100" qty=1',
        '2026-11-18T14:00:00.600Z INFO  service=inventory-service component=StockService traceId=f-001 event=stock_checked message="Проверка остатка товара" sku="SKU-100" available=2',
        '2026-11-18T14:00:00.800Z INFO  service=inventory-service component=DbClient traceId=f-001 event=stock_updated message="Остаток списан в БД" sku="SKU-100" newAvailable=1',
        '2026-11-18T14:00:01.000Z INFO  service=inventory-service component=Http traceId=f-001 event=request_completed message="Товар зарезервирован" status=200',
        '2026-11-18T14:00:01.200Z WARN  service=inventory-service component=RedisCache traceId=- event=cache_eviction message="Вытеснение старых ключей из кеша по политике LRU" evictedKeys=5',
        '2026-11-18T14:00:01.400Z INFO  service=inventory-service component=Http traceId=f-002 event=request_started message="Запрос на резервирование товара" path="/reserve" sku="SKU-100" qty=1',
        '2026-11-18T14:00:01.450Z INFO  service=inventory-service component=Http traceId=f-003 event=request_started message="Запрос на резервирование товара" path="/reserve" sku="SKU-100" qty=1',
        '2026-11-18T14:00:01.500Z INFO  service=inventory-service component=StockService traceId=f-002 event=stock_checked message="Проверка остатка товара" sku="SKU-100" available=1',
        '2026-11-18T14:00:01.520Z INFO  service=inventory-service component=StockService traceId=f-003 event=stock_checked message="Проверка остатка товара" sku="SKU-100" available=1',
        '2026-11-18T14:00:01.700Z INFO  service=inventory-service component=DbClient traceId=f-002 event=stock_updated message="Остаток списан в БД" sku="SKU-100" newAvailable=0',
        '2026-11-18T14:00:01.750Z INFO  service=inventory-service component=DbClient traceId=f-003 event=stock_updated message="Остаток списан в БД" sku="SKU-100" newAvailable=-1',
        '2026-11-18T14:00:01.800Z INFO  service=inventory-service component=Http traceId=f-002 event=request_completed message="Товар зарезервирован" status=200',
        '2026-11-18T14:00:01.850Z INFO  service=inventory-service component=Http traceId=f-003 event=request_completed message="Товар зарезервирован" status=200',
        '2026-11-18T14:00:02.000Z INFO  service=inventory-service component=AuditWorker traceId=- event=integrity_check_started message="Запущена фоновая сверка баланса склада"',
        '2026-11-18T14:00:02.200Z ERROR service=inventory-service component=AuditWorker traceId=- event=negative_stock_detected message="Обнаружен отрицательный остаток товара! Блокировка операций" sku="SKU-100" balance=-1',
        '2026-11-18T14:00:02.400Z INFO  service=inventory-service component=Http traceId=f-004 event=request_started message="Запрос на резервирование товара" path="/reserve" sku="SKU-200" qty=1',
        '2026-11-18T14:00:02.600Z ERROR service=inventory-service component=StockService traceId=f-004 event=service_locked message="Резервирование приостановлено из-за нарушения целостности данных"',
        '2026-11-18T14:00:02.800Z ERROR service=inventory-service component=Http traceId=f-004 event=request_completed message="Сервис временно недоступен" status=503',
        '2026-11-18T14:00:03.000Z INFO  service=inventory-service component=Http traceId=f-005 event=request_completed message="Проверка здоровья" path="/health" status=200'
      ].join('\n')
    },
    {
      id: 'test_case_09_migration',
      fileName: 'case_09test.txt',
      badge: 'Тест · Миграция БД',
      title: 'Тест 9: Ломающая миграция БД (RENAME phone→mobile) + ловушка WARN',
      description: 'Миграция переименовала колонку phone; проверяет также защиту от ложной сработки на SessionCleaner.',
      expected: {
        status: 'root_cause_found',
        ruleId: 'db_breaking_migration',
        component: 'MigrationRunner',
        rootCauseLine: 7,
        mustDifferFromLastError: true
      },
      content: [
        '2026-11-18T17:00:00.100Z INFO  service=users-service component=Startup traceId=- event=application_started message="Сервис пользователей запущен" version="2.0"',
        '2026-11-18T17:00:00.300Z INFO  service=users-service component=DbClient traceId=- event=db_connected message="Подключение к базе данных установлено" host="users-db.demo.example"',
        '2026-11-18T17:00:00.500Z INFO  service=users-service component=Http traceId=k-001 event=request_started message="Получен запрос профиля" path="/users/101"',
        '2026-11-18T17:00:00.700Z INFO  service=users-service component=DbClient traceId=k-001 event=query_completed message="Профиль прочитан: SELECT id, name, phone FROM users WHERE id=101" durationMs=8',
        '2026-11-18T17:00:00.900Z INFO  service=users-service component=Http traceId=k-001 event=request_completed message="Профиль отдан" status=200',
        '2026-11-18T17:00:01.200Z INFO  service=users-service component=MigrationRunner traceId=- event=migration_started message="Запущена миграция БД от команды аналитики" script="V14__rename_phone_to_mobile.sql"',
        '2026-11-18T17:00:01.400Z INFO  service=users-service component=MigrationRunner traceId=- event=migration_completed message="Миграция успешно выполнена: ALTER TABLE users RENAME COLUMN phone TO mobile" durationMs=45',
        '2026-11-18T17:00:01.600Z WARN  service=users-service component=SessionCleaner traceId=- event=expired_sessions_removed message="Удалены истёкшие токены сессий" count=128',
        '2026-11-18T17:00:01.900Z INFO  service=users-service component=Http traceId=k-002 event=request_started message="Получен запрос профиля" path="/users/102"',
        '2026-11-18T17:00:02.100Z ERROR service=users-service component=DbClient traceId=k-002 event=query_failed message="Ошибка выполнения SQL: column \'phone\' does not exist" sqlState="42703" exception="PSQLException"',
        '2026-11-18T17:00:02.300Z ERROR service=users-service component=UserService traceId=k-002 event=profile_load_failed message="Не удалось загрузить данные пользователя из БД"',
        '2026-11-18T17:00:02.500Z ERROR service=users-service component=Http traceId=k-002 event=request_completed message="Внутренняя ошибка сервера" status=500',
        '2026-11-18T17:00:02.800Z INFO  service=users-service component=Http traceId=k-003 event=request_started message="Получен запрос профиля" path="/users/103"',
        '2026-11-18T17:00:03.000Z ERROR service=users-service component=DbClient traceId=k-003 event=query_failed message="Ошибка выполнения SQL: column \'phone\' does not exist" sqlState="42703" exception="PSQLException"',
        '2026-11-18T17:00:03.200Z ERROR service=users-service component=UserService traceId=k-003 event=profile_load_failed message="Не удалось загрузить данные пользователя из БД"',
        '2026-11-18T17:00:03.400Z ERROR service=users-service component=Http traceId=k-003 event=request_completed message="Внутренняя ошибка сервера" status=500',
        '2026-11-18T17:00:03.700Z INFO  service=users-service component=Http traceId=k-004 event=request_completed message="Статус приложения" path="/health" status=200'
      ].join('\n')
    },
    {
      id: 'test_case_14_inodes',
      fileName: 'case_14test.txt',
      badge: 'Тест · Inodes',
      title: 'Тест 14: Исчерпание inodes (freeInodes=0) при 48.5 ГБ свободного места',
      description: 'Отличает исчерпание индексных дескрипторов от нехватки мегабайт на диске.',
      expected: {
        status: 'root_cause_found',
        ruleId: 'disk_inodes_exhausted',
        component: 'SpoolWriter',
        rootCauseLine: 9,
        mustDifferFromLastError: true
      },
      content: [
        '2026-11-18T22:00:00.100Z INFO  service=receipt-worker component=Startup traceId=- event=application_started message="Сервис формирования чеков запущен" version="1.7"',
        '2026-11-18T22:00:00.300Z INFO  service=receipt-worker component=DiskMonitor traceId=- event=volume_stats message="Проверка дискового раздела" mount="/var/spool/receipts" freeSpaceGb=48.5 totalInodes=100000 freeInodes=12',
        '2026-11-18T22:00:00.500Z INFO  service=receipt-worker component=Http traceId=s-001 event=request_started message="Запрос на регистрацию чека" path="/receipts" orderId=9001',
        '2026-11-18T22:00:00.700Z INFO  service=receipt-worker component=SpoolWriter traceId=s-001 event=temp_file_created message="Создан временный файл чека (не удаляется после отправки)" file="/var/spool/receipts/tmp_9001.xml" sizeBytes=412',
        '2026-11-18T22:00:00.900Z INFO  service=receipt-worker component=Http traceId=s-001 event=request_completed message="Чек зарегистрирован" status=201',
        '2026-11-18T22:00:01.100Z WARN  service=receipt-worker component=OfdClient traceId=- event=slow_response message="Повышенная задержка ответа от оператора фискальных данных" latencyMs=420',
        '2026-11-18T22:00:01.300Z INFO  service=receipt-worker component=BatchImporter traceId=- event=batch_loaded message="Загружен пакет ночных транзакций для фискализации" count=15',
        '2026-11-18T22:00:02.400Z INFO  service=receipt-worker component=SpoolWriter traceId=- event=batch_progress message="Обработано 11 чеков из пакета, создано 11 файлов по ~400 байт"',
        '2026-11-18T22:00:02.600Z ERROR service=receipt-worker component=SpoolWriter traceId=- event=file_create_failed message="Не удалось создать файл чека: No space left on device" code="ENOSPC" path="/var/spool/receipts/tmp_9013.xml"',
        '2026-11-18T22:00:02.800Z INFO  service=receipt-worker component=DiskMonitor traceId=- event=volume_stats message="Проверка дискового раздела после ошибки" mount="/var/spool/receipts" freeSpaceGb=48.5 totalInodes=100000 freeInodes=0',
        '2026-11-18T22:00:03.000Z INFO  service=receipt-worker component=Http traceId=s-002 event=request_started message="Запрос на регистрацию чека" path="/receipts" orderId=9014',
        '2026-11-18T22:00:03.200Z ERROR service=receipt-worker component=SpoolWriter traceId=s-002 event=file_create_failed message="Не удалось создать файл чека: No space left on device" code="ENOSPC"',
        '2026-11-18T22:00:03.400Z ERROR service=receipt-worker component=ReceiptService traceId=s-002 event=fiscalization_failed message="Ошибка сохранения временного файла чека"',
        '2026-11-18T22:00:03.600Z ERROR service=receipt-worker component=Http traceId=s-002 event=request_completed message="Внутренняя ошибка сервера" status=500',
        '2026-11-18T22:00:03.800Z INFO  service=receipt-worker component=Http traceId=s-003 event=request_completed message="Проверка работоспособности" path="/health" status=200'
      ].join('\n')
    },
    {
      id: 'qa_dns_failover',
      fileName: 'qa_14_dns_stale_cache_failover.log',
      badge: 'QA · DNS Failover',
      title: 'QA: Устаревший IP (10.10.0.11) после failover мастера БД → 500',
      description: 'Проверяет связку INFO-события failover (oldIp→newIp) с последующим отказом подключения на старый адрес.',
      expected: {
        status: 'root_cause_found',
        ruleId: 'stale_dns_failover',
        component: 'DbCluster',
        rootCauseLine: 4,
        mustDifferFromLastError: true
      },
      content: [
        '2026-11-20T15:00:00.100Z INFO  service=orders-app component=Startup traceId=- event=application_started message="Сервис запущен"',
        '2026-11-20T15:00:00.500Z INFO  service=orders-app component=DbClient traceId=n-1 event=query_completed host="10.10.0.11" status=200',
        '2026-11-20T15:00:01.000Z INFO  service=orders-app component=Http traceId=n-1 event=request_completed status=200',
        '2026-11-20T15:00:02.000Z INFO  service=orders-app component=DbCluster traceId=- event=failover_completed message="Выполнен failover мастера БД" oldIp="10.10.0.11" newIp="10.10.0.12"',
        '2026-11-20T15:00:03.000Z ERROR service=orders-app component=DbClient traceId=n-2 event=connect_failed message="Connection refused to 10.10.0.11:5432" ip="10.10.0.11" exception="ConnectException"',
        '2026-11-20T15:00:03.200Z ERROR service=orders-app component=Http traceId=n-2 event=request_completed message="Внутренняя ошибка сервера" status=500'
      ].join('\n')
    },
    {
      id: 'qa_multiservice_latency',
      fileName: 'qa_16_multiservice_retry_cascading_504.log',
      badge: 'QA · 3 сервиса',
      title: 'QA: Медленный SQL (WARN Full Table Scan) → таймаут клиента → 504',
      description: 'Межсервисный каскад из 3 сервисов: первопричина — WARN в inventory-service, а не SocketTimeoutException в checkout-service.',
      expected: {
        status: 'root_cause_found',
        ruleId: 'db_slow_query_lock',
        component: 'inventory-service/DbClient',
        rootCauseLine: 3,
        mustDifferFromLastError: true
      },
      content: [
        '2026-11-20T17:00:00.100Z INFO  service=api-gateway component=Http traceId=m-1 event=request_started method="POST" path="/checkout"',
        '2026-11-20T17:00:00.200Z INFO  service=checkout-service component=InventoryClient traceId=m-1 event=call_started dependency="inventory-service"',
        '2026-11-20T17:00:04.800Z WARN  service=inventory-service component=DbClient traceId=m-1 event=full_table_scan durationMs=4800 message="Full table scan on table stock: missing index"',
        '2026-11-20T17:00:05.000Z ERROR service=checkout-service component=InventoryClient traceId=m-1 dependency="inventory-service" exception="SocketTimeoutException" message="Превышено время ожидания ответа от inventory-service"',
        '2026-11-20T17:00:05.100Z ERROR service=api-gateway component=Http traceId=m-1 status=504 message="504 Gateway Timeout"'
      ].join('\n')
    },
    {
      id: 'edge_healthy_sber',
      fileName: 'edge_healthy_sber.log',
      badge: 'Edge · Штатный',
      title: 'Edge Case: Здоровый лог с безобидными WARN (без сбоя)',
      description: 'Проверяет, что сервис НЕ выдумывает ошибки на штатных WARN (cache_miss, deprecated, expired_sessions_removed, 400).',
      expected: {
        status: 'no_failure',
        ruleId: 'none',
        component: null,
        rootCauseLine: null,
        mustDifferFromLastError: false
      },
      content: [
        '2026-11-18T09:00:00.200Z INFO  service=orders-app component=Startup traceId=- event=application_started message="Приложение запущено" version="1.0"',
        '2026-11-18T09:00:00.600Z INFO  service=orders-app component=Http traceId=a-001 event=request_started message="Получен запрос" method="POST" path="/orders"',
        '2026-11-18T09:00:01.000Z INFO  service=orders-app component=Http traceId=a-001 event=request_completed message="Запрос обработан" status=201',
        '2026-11-18T09:00:01.200Z WARN  service=orders-app component=TemplateCache traceId=- event=cache_miss message="Шаблон отсутствует в кеше; чтение из локальных ресурсов"',
        '2026-11-18T09:00:01.400Z WARN  service=orders-app component=SessionCleaner traceId=- event=expired_sessions_removed message="Удалены истёкшие токены сессий" count=42',
        '2026-11-18T09:00:01.600Z WARN  service=orders-app component=Validation traceId=a-002 event=request_rejected message="В запросе отсутствует обязательное поле" field="customerId" status=400',
        '2026-11-18T09:00:01.800Z WARN  service=orders-app component=CurrencySync traceId=- event=rate_deviation message="Незначительное колебание курса валюты в пределах нормы" delta="0.02%"',
        '2026-11-18T09:00:02.000Z INFO  service=orders-app component=Http traceId=a-003 event=request_completed message="Страница состояния приложения доступна" path="/health" status=200'
      ].join('\n')
    },
    {
      id: 'edge_healthy_4xx',
      fileName: 'qa_11_healthy_client_4xx_warns.log',
      badge: 'Edge · Клиентские 4xx',
      title: 'Edge Case: Здоровый лог с клиентскими 400 / 404 / 422 (без сбоя)',
      description: 'Проверяет, что ошибки валидации клиента (4xx) не принимаются за серверный инцидент.',
      expected: {
        status: 'no_failure',
        ruleId: 'none',
        component: null,
        rootCauseLine: null,
        mustDifferFromLastError: false
      },
      content: [
        '2026-11-20T12:10:00.100Z INFO  service=portal component=Startup traceId=- event=application_started message="Сервис запущен"',
        '2026-11-20T12:10:00.500Z WARN  service=portal component=Validation traceId=v-1 event=request_rejected message="Не заполнено поле email" status=400',
        '2026-11-20T12:10:00.900Z WARN  service=portal component=Router traceId=v-2 event=route_not_found message="Страница не найдена" status=404',
        '2026-11-20T12:10:01.200Z WARN  service=portal component=TemplateCache traceId=- event=cache_miss message="Шаблон отсутствует в кеше"',
        '2026-11-20T12:10:01.500Z WARN  service=portal component=Validation traceId=v-3 event=request_rejected message="Неверный формат телефона" status=422',
        '2026-11-20T12:10:02.000Z INFO  service=portal component=Http traceId=v-4 event=request_completed status=200'
      ].join('\n')
    },
    {
      id: 'edge_empty_file',
      fileName: 'qa_01_empty_file.log',
      badge: 'Edge · Пустой файл',
      title: 'Edge Case: Пустой файл (0 байт)',
      description: 'Проверяет корректную реакцию на пустой файл — статус «Недостаточно данных» без падения.',
      expected: {
        status: 'insufficient_data',
        ruleId: null,
        component: null,
        rootCauseLine: null,
        mustDifferFromLastError: false
      },
      content: ''
    },
    {
      id: 'edge_insufficient',
      fileName: 'edge_insufficient.txt',
      badge: 'Edge · Мало данных',
      title: 'Edge Case: Недостаточно данных для диагностики',
      description: 'Проверяет требование кейса: «Если данных мало, сервис сообщает об этом», а не выдумывает причину.',
      expected: {
        status: 'insufficient_data',
        ruleId: null,
        component: null,
        rootCauseLine: null,
        mustDifferFromLastError: false
      },
      content: [
        '2026-11-28 12:00:01 INFO Startup',
        '2026-11-28 12:00:02 ERROR Request failed (500 Internal Server Error)'
      ].join('\n')
    }
  ];

  root.Samples = {
    DEMO_CASES: DEMO_CASES
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = root.Samples;
  }
})(typeof window !== 'undefined' ? window : globalThis);
