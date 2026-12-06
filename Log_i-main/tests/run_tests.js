/**
 * Hardened Engine Verification & Stress Suite (v3)
 * Запуск: node tests/run_tests.js  ИЛИ  открыть tests/test_runner.html в браузере
 */
(function () {
  'use strict';

  const isNode = typeof require === 'function' && typeof window === 'undefined';
  const Parser = isNode ? require('../js/parser.js') : window.LogRCA.Parser;
  const Patterns = isNode ? require('../js/patterns.js') : window.LogRCA.Patterns;
  const Analyzer = isNode ? require('../js/analyzer.js') : window.LogRCA.Analyzer;
  const Samples = isNode ? require('../js/samples.js') : window.LogRCA.Samples;
  const Benchmark = isNode ? require('../js/benchmark.js') : window.LogRCA.Benchmark;

  if (isNode) {
    globalThis.LogRCA = { Parser: Parser, Patterns: Patterns, Analyzer: Analyzer, Samples: Samples, Benchmark: Benchmark };
  }

  const failures = [];
  let extraTestsChecked = 0;

  function assert(cond, msg) {
    if (!cond) failures.push(msg);
  }

  function assertMonotonicChain(res, label) {
    if (!res.causalChain || res.causalChain.length <= 1) return;
    for (let i = 1; i < res.causalChain.length; i++) {
      assert(
        res.causalChain[i].lineNumber > res.causalChain[i - 1].lineNumber,
        label + ': non-monotonic causalChain at step ' + i + ' (#' + res.causalChain[i - 1].lineNumber + ' -> #' + res.causalChain[i].lineNumber + ')'
      );
    }
  }

  // 1. Встроенный бенчмарк из js/samples.js (8 сценариев)
  const bench = Benchmark.runBenchmark();
  bench.results.forEach(function (r) {
    assert(
      r.passed,
      'Benchmark FAILED for ' + r.fileName + ': expected=' + r.expectedStatus + '/' + r.expectedComponent + '/#' + r.expectedLine +
      ', actual=' + r.actualStatus + '/' + r.actualComponent + '/#' + r.actualLine
    );
  });

  // 2. В Node.js / GitHub Actions CI прогоняем все 16 реальных файлов из case_logs/
  let realFilesChecked = 0;
  if (isNode) {
    const fs = require('fs');
    const path = require('path');
    const rootDir = path.resolve(__dirname, '..');

    const REAL_SUITE = [
      { rel: 'case_logs/case_01.log', ruleId: 'config_bad_host', comp: 'Config', line: 14 },
      { rel: 'case_logs/case_02.txt', ruleId: 'disk_full', comp: 'file-store/FileWriter', line: 19 },
      { rel: 'case_logs/case_03.log', ruleId: 'db_connection_leak', comp: 'ExportService / DbPool', line: 29 },
      { rel: 'case_logs/extra_tests/case_04test.txt', ruleId: 'tls_cert_expired', comp: 'TokenSigner', line: 16 },
      { rel: 'case_logs/extra_tests/case_05test.txt', ruleId: 'config_bad_timeout', comp: 'Config', line: 8 },
      { rel: 'case_logs/extra_tests/case_06test.txt', ruleId: 'race_condition_integrity', comp: 'StockService / DbClient', line: 13 },
      { rel: 'case_logs/extra_tests/case_07test.txt', ruleId: 'oom_memory', comp: 'ImageDecoder', line: 14 },
      { rel: 'case_logs/extra_tests/case_08test.txt', ruleId: 'retry_storm', comp: 'HttpClient / RecoClient', line: 16 },
      { rel: 'case_logs/extra_tests/case_09test.txt', ruleId: 'db_breaking_migration', comp: 'MigrationRunner', line: 7 },
      { rel: 'case_logs/extra_tests/case_10test.txt', ruleId: 'fd_exhausted', comp: 'SmsClient', line: 11 },
      { rel: 'case_logs/extra_tests/case_11test.txt', ruleId: 'thread_pool_starvation', comp: 'QuoteService', line: 15 },
      { rel: 'case_logs/extra_tests/case_12test.txt', ruleId: 'thread_pool_starvation', comp: 'QuoteService', line: 15 },
      { rel: 'case_logs/extra_tests/case_13test.txt', ruleId: 'db_integer_overflow', comp: 'DbClient', line: 11 },
      { rel: 'case_logs/extra_tests/case_14test.txt', ruleId: 'disk_inodes_exhausted', comp: 'SpoolWriter', line: 9 },
      { rel: 'case_logs/extra_tests/case_15test.txt', ruleId: 'data_serialization', comp: 'JsonDeserializer', line: 10 },
      { rel: 'case_logs/extra_tests/case_16test.txt', ruleId: 'oom_memory', comp: 'LocalCache', line: 11 }
    ];

    REAL_SUITE.forEach(function (tc) {
      const fullPath = path.join(rootDir, tc.rel);
      if (!fs.existsSync(fullPath)) return;
      realFilesChecked++;
      const text = fs.readFileSync(fullPath, 'utf8');
      const res = Analyzer.analyzeLog(text, { fileName: path.basename(tc.rel) });
      assert(res.status === 'root_cause_found', tc.rel + ': expected root_cause_found, got ' + res.status);
      assert(res.meta.stats.levelCounts.UNKNOWN === 0, tc.rel + ': parser left UNKNOWN levels=' + res.meta.stats.levelCounts.UNKNOWN);
      assert(res.rootCause && res.rootCause.ruleId === tc.ruleId, tc.rel + ': expected rule ' + tc.ruleId + ', got ' + (res.rootCause && res.rootCause.ruleId));
      assert(res.component && res.component.name === tc.comp, tc.rel + ': expected comp ' + tc.comp + ', got ' + (res.component && res.component.name));
      assert(res.rootCause && res.rootCause.lineNumber === tc.line, tc.rel + ': expected line #' + tc.line + ', got #' + (res.rootCause && res.rootCause.lineNumber));
      assert(res.antiNaiveComparison && res.antiNaiveComparison.differsFromLastError === true, tc.rel + ': must differ from last error');
      assertMonotonicChain(res, tc.rel);
    });

    const REAL_DATASET_SUITE = [
      { rel: 'case_logs/real_datasets/rcaeval_ob_adservice_npe.log', status: 'root_cause_found', ruleId: 'code_runtime_exception', comp: 'adservice' },
      { rel: 'case_logs/real_datasets/rcaeval_ob_adservice_port_in_use.log', status: 'root_cause_found', ruleId: 'port_in_use', comp: 'adservice' },
      { rel: 'case_logs/real_datasets/rcaeval_ob_cartservice_overflow.log', status: 'root_cause_found', ruleId: 'code_runtime_exception', comp: 'cartservice' },
      { rel: 'case_logs/real_datasets/rcaeval_ob_emailservice_attr_error.log', status: 'root_cause_found', ruleId: 'code_runtime_exception', comp: 'emailservice' },
      { rel: 'case_logs/real_datasets/rcaeval_ob_emailservice_type_error.log', status: 'root_cause_found', ruleId: 'code_runtime_exception', comp: 'emailservice' },
      { rel: 'case_logs/real_datasets/rcaeval_ob_emailservice_not_impl.log', status: 'root_cause_found', ruleId: 'code_runtime_exception', comp: 'emailservice' },
      { rel: 'case_logs/real_datasets/rcaeval_tt_route_javaagent.log', status: 'root_cause_found', ruleId: 'generic_component_error', comp: 'ts-route-service' },
      { rel: 'case_logs/real_datasets/loghub_hadoop_noroute_slice.log', status: 'root_cause_found', ruleId: 'dns_network', comp: 'TaskAttemptListenerImpl' },
      { rel: 'case_logs/real_datasets/loghub_openstack_nova_slice.log', status: 'no_failure', ruleId: 'none', comp: null }
    ];

    REAL_DATASET_SUITE.forEach(function (tc) {
      const fullPath = path.join(rootDir, tc.rel);
      if (!fs.existsSync(fullPath)) return;
      realFilesChecked++;
      const text = fs.readFileSync(fullPath, 'utf8');
      const res = Analyzer.analyzeLog(text, { fileName: path.basename(tc.rel) });
      assert(res.status === tc.status, tc.rel + ': expected status ' + tc.status + ', got ' + res.status);
      if (tc.status === 'root_cause_found') {
        assert(res.rootCause && res.rootCause.ruleId === tc.ruleId, tc.rel + ': expected rule ' + tc.ruleId + ', got ' + (res.rootCause && res.rootCause.ruleId));
        assert(res.component && res.component.name === tc.comp, tc.rel + ': expected comp ' + tc.comp + ', got ' + (res.component && res.component.name));
        assertMonotonicChain(res, tc.rel);
      }
    });
  }

  // 3. Adversarial, Edge-Case & Stress Tests (18 проверок)

  // 3.1 Пустой файл
  extraTestsChecked++;
  assert(Analyzer.analyzeLog('   \n  ', { fileName: 'empty.log' }).status === 'insufficient_data', 'Empty file failed');

  // 3.2 Файл из 1 строки
  extraTestsChecked++;
  assert(Analyzer.analyzeLog('2026-11-28 10:00:00 ERROR [api] Something failed', { fileName: 'one.log' }).status === 'insufficient_data', 'Single line failed');

  // 3.3 Обычный текст без структуры логов
  extraTestsChecked++;
  assert(Analyzer.analyzeLog('Привет команда\nЭто просто обычный текст\nБез структуры логов', { fileName: 'notes.txt' }).status === 'insufficient_data', 'Plain prose failed');

  // 3.4 UTF-8 BOM + ANSI escape-коды терминала
  extraTestsChecked++;
  const bomAnsiLog = [
    '\uFEFF2026-11-28 14:00:01 \x1b[32mINFO\x1b[0m [api-gw] Started',
    '2026-11-28 14:00:02 \x1b[31mERROR\x1b[0m [db-node] Connection refused to postgres:5432',
    '2026-11-28 14:00:03 \x1b[31mERROR\x1b[0m [api-gw] Upstream error calling db-node -> 503 Service Unavailable'
  ].join('\n');
  const bomAnsiRes = Analyzer.analyzeLog(bomAnsiLog, { fileName: 'bom_ansi.log' });
  assert(bomAnsiRes.status === 'root_cause_found' && bomAnsiRes.component.name === 'db-node' && bomAnsiRes.rootCause.lineNumber === 2, 'BOM + ANSI test failed');

  // 3.5 Многострочный Python Traceback (финальная строка исключения без отступа!)
  extraTestsChecked++;
  const pyLog = [
    '2026-11-28 15:00:01,123456 - order_worker - INFO - Starting order sync',
    '2026-11-28 15:00:02,654321 - db_layer - ERROR - Query execution failed',
    'Traceback (most recent call last):',
    '  File "/app/db.py", line 44, in query',
    '    conn = connect()',
    'psycopg2.OperationalError: could not connect to server: Connection refused',
    '2026-11-28 15:00:03,100000 - order_worker - ERROR - Failed to sync orders due to db_layer',
    '2026-11-28 15:00:03,200000 - api_gateway - ERROR - Returning 500 Internal Server Error'
  ].join('\n');
  const pyRes = Analyzer.analyzeLog(pyLog, { fileName: 'python_tb.log' });
  assert(pyRes.status === 'root_cause_found' && pyRes.component.name === 'db_layer' && pyRes.rootCause.lineNumber === 2, 'Python traceback component/line failed');
  assert(pyRes.evidenceLines.some(function (e) { return e.lineNumber === 6; }), 'Python traceback must cite line #6 OperationalError');

  // 3.6 Глубокая 3-уровневая Java цепочка Caused by: (выбирается самая глубокая причина!)
  extraTestsChecked++;
  const deepJavaLog = [
    '2026-11-28 16:00:01 INFO [billing] Processing batch',
    '2026-11-28 16:00:02 ERROR [dao] Persistence failure',
    '  org.springframework.web.NestedServletException: Request processing failed',
    '  at com.app.Controller.handle(Controller.java:10)',
    '  Caused by: javax.persistence.PersistenceException: Wrapper error',
    '  at com.app.Dao.save(Dao.java:52)',
    '  Caused by: java.sql.SQLException: Connection failed',
    '  Caused by: java.net.UnknownHostException: db-prod.internal',
    '2026-11-28 16:00:03 ERROR [api-gateway] 500 Internal Server Error'
  ].join('\n');
  const deepJavaRes = Analyzer.analyzeLog(deepJavaLog, { fileName: 'deep_java.log' });
  assert(deepJavaRes.status === 'root_cause_found' && deepJavaRes.rootCause.ruleId === 'dns_network', 'Deep Java Caused by must detect dns_network, got ' + (deepJavaRes.rootCause && deepJavaRes.rootCause.ruleId));
  assert(deepJavaRes.evidenceLines.some(function (e) { return e.lineNumber === 8; }), 'Deep Java must cite deepest Caused by line #8');

  // 3.7 Ловушка здорового лога с WARN "используется значение по умолчанию" + 400 + 429
  extraTestsChecked++;
  const healthyDefaultWarn = [
    '2026-11-18T12:00:00.100Z INFO  service=app component=Startup traceId=- event=application_started message="Запущено"',
    '2026-11-18T12:00:00.200Z WARN  service=app component=Config traceId=- message="Параметр конфигурации CACHE_TTL не задан, используется значение по умолчанию"',
    '2026-11-18T12:00:01.000Z WARN  service=app component=Validation traceId=r-1 event=request_rejected message="Некорректный формат поля" status=422',
    '2026-11-18T12:00:01.500Z WARN  service=app component=RateLimiter traceId=r-2 event=rate_limit_exceeded message="Превышен лимит попыток" status=429',
    '2026-11-18T12:00:02.000Z INFO  service=app component=Http traceId=r-3 event=request_completed message="ОК" status=200'
  ].join('\n');
  const healthyDefRes = Analyzer.analyzeLog(healthyDefaultWarn, { fileName: 'healthy_default.log' });
  assert(healthyDefRes.status === 'no_failure', 'Healthy log with default-config WARN must return no_failure, got ' + healthyDefRes.status);

  // 3.8 Одиночная самовосстановившаяся ошибка в начале файла НЕ должна перебивать реальный каскад через 5 минут
  extraTestsChecked++;
  const recoveredBlipLog = [
    '2026-11-18T10:00:01.000Z ERROR service=app component=DbClient traceId=t-1 message="Кратковременный разрыв соединения с базой данных"',
    '2026-11-18T10:00:02.000Z INFO  service=app component=DbClient traceId=t-1 message="Reconnected to database successfully"',
    '2026-11-18T10:00:03.000Z INFO  service=app component=Http traceId=t-1 event=request_completed message="OK" path="/orders" status=200',
    '2026-11-18T10:02:00.000Z INFO  service=app component=Http traceId=t-2 event=request_completed message="OK" path="/orders" status=200',
    '2026-11-18T10:05:00.000Z ERROR service=app component=DiskWriter traceId=t-9 message="No space left on device" code="ENOSPC"',
    '2026-11-18T10:05:00.200Z ERROR service=app component=OrderService traceId=t-9 message="Не удалось сохранить заявку"',
    '2026-11-18T10:05:00.400Z ERROR service=app component=Http traceId=t-9 message="Внутренняя ошибка сервера" status=500'
  ].join('\n');
  const blipRes = Analyzer.analyzeLog(recoveredBlipLog, { fileName: 'recovered_blip.log' });
  assert(blipRes.status === 'root_cause_found' && blipRes.component.name === 'DiskWriter' && blipRes.rootCause.lineNumber === 5, 'Recovered early blip hijacked main cascade: got #' + (blipRes.rootCause && blipRes.rootCause.lineNumber));

  // 3.9 Ранний несвязанный ERROR НЕ блокирует структурный детектор Config (oldHost -> newHost)
  extraTestsChecked++;
  const earlyErrPlusConfig = [
    '2026-11-18T08:50:00.000Z ERROR service=orders-app component=MailSender traceId=m-1 message="SMTP temporary failure"',
    '2026-11-18T09:00:00.000Z INFO  service=orders-app component=Http traceId=a-1 event=request_completed path="/orders" status=201',
    '2026-11-18T09:01:00.000Z INFO  service=orders-app component=Config traceId=- event=config_applied message="Обновлены настройки БД" oldHost="db-ok.internal" newHost="db-typo.internal"',
    '2026-11-18T09:01:01.000Z ERROR service=orders-app component=DbClient traceId=a-2 event=name_resolution_failed message="Имя узла не найдено" host="db-typo.internal" exception="UnknownHostException"',
    '2026-11-18T09:01:01.200Z ERROR service=orders-app component=Http traceId=a-2 message="Внутренняя ошибка сервера" status=500'
  ].join('\n');
  const earlyCfgRes = Analyzer.analyzeLog(earlyErrPlusConfig, { fileName: 'early_err_cfg.log' });
  assert(earlyCfgRes.rootCause && earlyCfgRes.rootCause.ruleId === 'config_bad_host' && earlyCfgRes.rootCause.lineNumber === 3, 'Early unrelated error blocked config_bad_host detector');

  // 3.10 Активные долгие запросы в пуле (БЕЗ request_completed) НЕ помечаются ложно как утечка закрытых запросов
  extraTestsChecked++;
  const slowActivePoolLog = [
    '2026-11-18T11:00:00.100Z INFO  service=app component=DbPool traceId=- event=pool_created maxConnections=2 active=0 idle=2',
    '2026-11-18T11:00:01.000Z INFO  service=app component=DbPool traceId=s-1 event=connection_acquired connectionId="c-1" active=1 idle=1',
    '2026-11-18T11:00:01.100Z INFO  service=app component=DbPool traceId=s-2 event=connection_acquired connectionId="c-2" active=2 idle=0',
    '2026-11-18T11:00:04.100Z ERROR service=app component=DbPool traceId=s-3 event=connection_acquire_timeout message="Время ожидания свободного подключения истекло" timeoutMs=3000 active=2 idle=0',
    '2026-11-18T11:00:04.200Z ERROR service=app component=Http traceId=s-3 message="Внутренняя ошибка сервера" status=500'
  ].join('\n');
  const slowPoolRes = Analyzer.analyzeLog(slowActivePoolLog, { fileName: 'slow_pool.log' });
  assert(slowPoolRes.rootCause && slowPoolRes.rootCause.ruleId === 'db_pool_exhausted', 'Active in-flight queries must be db_pool_exhausted, not db_connection_leak, got ' + (slowPoolRes.rootCause && slowPoolRes.rootCause.ruleId));

  // 3.11 Read-Only реплика после фейловера (SQLState=25006)
  extraTestsChecked++;
  const roLog = [
    '2026-11-18T12:00:01Z WARN  service=orders component=DbCluster traceId=- message="Switched to replica node db-replica-2"',
    '2026-11-18T12:00:02Z ERROR service=orders component=DbClient traceId=r-1 message="cannot execute INSERT in a read-only transaction" sqlState="25006"',
    '2026-11-18T12:00:03Z ERROR service=orders component=Http traceId=r-1 message="500 Internal Server Error" status=500'
  ].join('\n');
  const roRes = Analyzer.analyzeLog(roLog, { fileName: 'readonly.log' });
  assert(roRes.rootCause && roRes.rootCause.ruleId === 'readonly_mode' && roRes.rootCause.lineNumber === 2, 'Read-only replica test failed');

  // 3.12 Взаимная блокировка БД (Deadlock SQLState=40P01)
  extraTestsChecked++;
  const dlLog = [
    '2026-11-18T12:00:01Z WARN  service=pay component=DbClient traceId=p-1 message="Waiting for lock on table accounts"',
    '2026-11-18T12:00:03Z ERROR service=pay component=DbClient traceId=p-1 message="ERROR: deadlock detected" sqlState="40P01"',
    '2026-11-18T12:00:03Z ERROR service=pay component=Http traceId=p-1 message="500 Internal Server Error" status=500'
  ].join('\n');
  const dlRes = Analyzer.analyzeLog(dlLog, { fileName: 'deadlock.log' });
  assert(dlRes.rootCause && dlRes.rootCause.ruleId === 'db_deadlock' && dlRes.rootCause.lineNumber === 2, 'Deadlock test failed');

  // 3.13 Рассинхронизация часов (NTP Clock Skew)
  extraTestsChecked++;
  const skewLog = [
    '2026-11-18T12:00:01Z WARN  service=auth component=NtpSync traceId=- message="NTP offset drift detected (+45s)"',
    '2026-11-18T12:00:02Z ERROR service=auth component=JwtVerifier traceId=a-1 message="JWT not valid yet: iat is in the future (clock skew)"',
    '2026-11-18T12:00:02Z ERROR service=auth component=Http traceId=a-1 message="500 Internal Server Error" status=500'
  ].join('\n');
  const skewRes = Analyzer.analyzeLog(skewLog, { fileName: 'clock_skew.log' });
  assert(skewRes.rootCause && skewRes.rootCause.ruleId === 'clock_skew' && skewRes.rootCause.lineNumber === 2, 'Clock skew test failed');

  // 3.14 Бесконечная рекурсия (StackOverflowError)
  extraTestsChecked++;
  const soLog = [
    '2026-11-18T12:00:01Z INFO  service=catalog component=Http traceId=c-1 message="GET /tree"',
    '2026-11-18T12:00:02Z ERROR service=catalog component=TreeSerializer traceId=c-1 message=" Serialization crashed" exception="StackOverflowError"',
    '2026-11-18T12:00:02Z ERROR service=catalog component=Http traceId=c-1 message="500 Internal Server Error" status=500'
  ].join('\n');
  const soRes = Analyzer.analyzeLog(soLog, { fileName: 'stackoverflow.log' });
  assert(soRes.rootCause && soRes.rootCause.ruleId === 'cpu_stackoverflow' && soRes.rootCause.lineNumber === 2, 'StackOverflow test failed');

  // 3.15 Конфликт порта (EADDRINUSE)
  extraTestsChecked++;
  const portLog = [
    '2026-11-18T12:00:01Z INFO  service=gw component=Startup message="Starting HTTP listener"',
    '2026-11-18T12:00:02Z FATAL service=gw component=NetServer message="Bind failed: EADDRINUSE address already in use :::8080"',
    '2026-11-18T12:00:02Z ERROR service=gw component=Supervisor message="Service failed to start"'
  ].join('\n');
  const portRes = Analyzer.analyzeLog(portLog, { fileName: 'port.log' });
  assert(portRes.rootCause && portRes.rootCause.ruleId === 'port_in_use' && portRes.rootCause.lineNumber === 2, 'EADDRINUSE test failed');

  // 3.16 Container OOMKilled (Exit code 137)
  extraTestsChecked++;
  const oom137Log = [
    '2026-11-18T12:00:01Z WARN  service=ml-worker component=MemoryMonitor message="Memory usage 96%"',
    '2026-11-18T12:00:02Z FATAL service=ml-worker component=KubeletWatch message="Container killed: OOMKilled (Exit code 137)"',
    '2026-11-18T12:00:03Z ERROR service=api-gw component=Http message="502 Bad Gateway calling ml-worker" status=502'
  ].join('\n');
  const oom137Res = Analyzer.analyzeLog(oom137Log, { fileName: 'oom137.log' });
  assert(oom137Res.rootCause && oom137Res.rootCause.ruleId === 'oom_memory' && oom137Res.rootCause.lineNumber === 2, 'OOMKilled 137 test failed');

  // 3.17 NDJSON + Logfmt обратная совместимость
  extraTestsChecked++;
  const logfmtLog = [
    'ts=2026-11-28T15:00:01Z level=info service=api-gateway msg="GET /cart" req_id=R-77',
    'ts=2026-11-28T15:00:02Z level=error service=redis-cache msg="Redis connection refused on 10.0.0.8:6379" req_id=R-77',
    'ts=2026-11-28T15:00:03Z level=error service=session-api msg="Failed to call redis-cache: timeout" req_id=R-77',
    'ts=2026-11-28T15:00:04Z level=error service=api-gateway msg="Returning 503 Service Unavailable" req_id=R-77'
  ].join('\n');
  const logfmtRes = Analyzer.analyzeLog(logfmtLog, { fileName: 'logfmt_redis.log' });
  assert(logfmtRes.status === 'root_cause_found' && logfmtRes.component.name === 'redis-cache' && logfmtRes.rootCause.lineNumber === 2, 'Logfmt Redis failed');

  // 3.18 Стресс-тест производительности и точности на большом логе (10 000 строк, включая 1 500 ошибок!)
  extraTestsChecked++;
  const bigLines = [];
  for (let i = 0; i < 8499; i++) {
    bigLines.push('2026-11-18T09:00:00.100Z INFO  service=core component=Http traceId=ok-' + i + ' event=request_completed message="OK" status=200');
  }
  // Строка #8500 — реальная первопричина
  bigLines.push('2026-11-18T09:10:00.000Z ERROR service=core component=RedisCache traceId=inc-1 message="Redis connection refused on 10.0.0.5:6379"');
  // 1500 вторичных 503 ошибок следом
  for (let j = 1; j <= 1500; j++) {
    bigLines.push('2026-11-18T09:10:01.000Z ERROR service=core component=Http traceId=inc-' + j + ' message="Service Unavailable calling RedisCache" status=503');
  }
  const bigRes = Analyzer.analyzeLog(bigLines.join('\n'), { fileName: 'stress_10k.log' });
  assert(bigRes.status === 'root_cause_found' && bigRes.component.name === 'RedisCache' && bigRes.rootCause.lineNumber === 8500, '10k stress root cause failed: got #' + (bigRes.rootCause && bigRes.rootCause.lineNumber));
  assert(bigRes.meta.analysisTimeMs < 1000, '10k stress test too slow: ' + bigRes.meta.analysisTimeMs + ' ms');

  // 3.19 Реальный ИИ-лог без внутренних модулей (только Startup, Heartbeat и Http 500) -> Недостаточно данных!
  extraTestsChecked++;
  const testingCase3 = [
    '2026-11-18T18:00:00.100Z INFO  service=analytics-app component=Startup traceId=- event=application_started message="Сервис аналитики запущен" version="1.0"',
    '2026-11-18T18:00:00.300Z INFO  service=analytics-app component=Http traceId=m-001 event=request_started message="Запрос на построение графика" method="GET" path="/charts/sales"',
    '2026-11-18T18:00:00.600Z INFO  service=analytics-app component=Http traceId=m-001 event=request_completed message="График сформирован" status=200',
    '2026-11-18T18:00:01.000Z INFO  service=analytics-app component=Http traceId=m-002 event=request_started message="Запрос на построение графика" method="GET" path="/charts/sales"',
    '2026-11-18T18:00:01.400Z ERROR service=analytics-app component=Http traceId=m-002 event=request_completed message="Внутренняя ошибка сервера" status=500',
    '2026-11-18T18:00:01.800Z INFO  service=analytics-app component=Http traceId=m-003 event=request_started message="Запрос на построение графика" method="GET" path="/charts/users"',
    '2026-11-18T18:00:02.200Z ERROR service=analytics-app component=Http traceId=m-003 event=request_completed message="Внутренняя ошибка сервера" status=500',
    '2026-11-18T18:00:02.500Z INFO  service=analytics-app component=Heartbeat traceId=- event=application_running message="Сервис активен"'
  ].join('\n');
  const tc3Res = Analyzer.analyzeLog(testingCase3, { fileName: 'testing_case3.txt' });
  assert(tc3Res.status === 'insufficient_data', 'testing_case3.txt must return insufficient_data, got ' + tc3Res.status + ' (conf=' + tc3Res.confidence + ')');

  // 3.20 Лог с голой общей фразой «Произошла неизвестная ошибка» без каскада -> Недостаточно данных!
  extraTestsChecked++;
  const vagueAiLog = [
    '2026-11-18T10:00:00Z INFO  [App] Сервис запущен',
    '2026-11-18T10:00:01Z INFO  [App] Обработка задачи #10',
    '2026-11-18T10:00:02Z ERROR [App] Произошла неизвестная ошибка',
    '2026-11-18T10:00:05Z INFO  [App] Сервис работает'
  ].join('\n');
  const vagueRes = Analyzer.analyzeLog(vagueAiLog, { fileName: 'vague_ai.log' });
  assert(vagueRes.status === 'insufficient_data', 'Vague generic error must return insufficient_data, got ' + vagueRes.status);

  // 3.21 Произвольный ИИ-лог с нестандартной доменной причиной (без готовой регулярки) -> высокая уверенность >= 87%!
  extraTestsChecked++;
  const customDomainAiLog = [
    '2026-12-01 12:00:01 INFO  [ApiGateway] req=R-500 POST /reports/pdf',
    '2026-12-01 12:00:02 ERROR [FontLoader] req=R-500 Повреждена таблица глифов в шрифте CorporateSans.otf (FontFormatException)',
    '2026-12-01 12:00:03 ERROR [PdfRenderer] req=R-500 Не удалось отрендерить страницу документа из-за сбоя FontLoader',
    '2026-12-01 12:00:03 ERROR [ApiGateway] req=R-500 POST /reports/pdf -> 500 Internal Server Error'
  ].join('\n');
  const customDomRes = Analyzer.analyzeLog(customDomainAiLog, { fileName: 'custom_domain_ai.log' });
  assert(customDomRes.status === 'root_cause_found' && customDomRes.component.name === 'FontLoader' && customDomRes.confidence >= 87,
    'Custom domain AI log failed: status=' + customDomRes.status + ', comp=' + (customDomRes.component && customDomRes.component.name) + ', conf=' + customDomRes.confidence);

  // 3.22 Произвольный короткий ИИ-лог с ClickHouse / NullPointer -> уверенность >= 90%!
  extraTestsChecked++;
  const aiNpeLog = [
    '2026-12-01 14:10:00 INFO [CartApi] req_id=c-9 Расчёт корзины',
    '2026-12-01 14:10:01 ERROR [DiscountCalc] req_id=c-9 NullPointerException: user.loyaltyTier is null',
    '2026-12-01 14:10:01 ERROR [CartApi] req_id=c-9 Внутренняя ошибка сервера (500)'
  ].join('\n');
  const aiNpeRes = Analyzer.analyzeLog(aiNpeLog, { fileName: 'ai_npe.log' });
  assert(aiNpeRes.status === 'root_cause_found' && aiNpeRes.rootCause.ruleId === 'code_runtime_exception' && aiNpeRes.confidence >= 90,
    'AI NPE log failed: conf=' + aiNpeRes.confidence);

  // 3.23 Длинный лог (1000 строк): ранняя фоновая ловушка (Metrics affectsRequests=false + самовосстановление) + межсервисный каскад по jobId/schemaVersion!
  extraTestsChecked++;
  const longMultiSvcLines = [];
  longMultiSvcLines.push('2026-11-20T13:00:00.100Z INFO  service=shipping-app component=Startup traceId=- event=application_started message="Сервис запущен" version="3.1"');
  longMultiSvcLines.push('2026-11-20T13:00:00.200Z INFO  service=route-worker component=Deserializer traceId=- event=schema_supported message="Загружена схема входящих событий" supportedVersion=1');
  for (let i = 3; i <= 120; i++) {
    longMultiSvcLines.push('2026-11-20T13:00:05.000Z INFO  service=shipping-app component=Http traceId=ok-' + i + ' event=request_completed message="Запрос обработан" path="/shipments" status=200');
  }
  // Строки 121-123: фоновая ловушка
  longMultiSvcLines.push('2026-11-20T13:00:12.100Z WARN  service=shipping-app component=Metrics traceId=- event=metrics_delivery_delayed message="Внешний сборщик метрик временно недоступен" dependency="metrics-collector"');
  longMultiSvcLines.push('2026-11-20T13:00:12.200Z ERROR service=shipping-app component=Metrics traceId=- event=metrics_push_failed message="Не удалось отправить необязательные метрики" exception="SocketTimeoutException" affectsRequests=false');
  longMultiSvcLines.push('2026-11-20T13:00:12.300Z INFO  service=shipping-app component=Metrics traceId=- event=metrics_push_completed message="Повторная отправка метрик завершена"');
  for (let i = 124; i <= 480; i++) {
    longMultiSvcLines.push('2026-11-20T13:00:30.000Z INFO  service=shipping-app component=Http traceId=ok-' + i + ' event=request_completed message="Запрос обработан" path="/shipments" status=200');
  }
  // Строки 481-483: релиз и смена схемы событий
  longMultiSvcLines.push('2026-11-20T13:00:48.100Z INFO  service=shipping-app component=Deployment traceId=- event=release_activated message="Активирована версия отправителя событий" oldVersion="3.1" newVersion="3.2"');
  longMultiSvcLines.push('2026-11-20T13:00:48.200Z INFO  service=shipping-app component=EventPublisher traceId=- event=schema_selected message="Выбрана версия схемы исходящих событий" oldSchemaVersion=1 newSchemaVersion=2 topic="route-requests"');
  longMultiSvcLines.push('2026-11-20T13:00:48.300Z INFO  service=route-worker component=Deserializer traceId=- event=schema_supported message="Версия схемы потребителя не изменена" supportedVersion=1');
  for (let i = 484; i <= 490; i++) {
    longMultiSvcLines.push('2026-11-20T13:00:48.600Z INFO  service=shipping-app component=Http traceId=ok-' + i + ' event=request_completed message="Запрос обработан" path="/shipments" status=200');
  }
  // Строки 491-498: межсервисный каскад (shipping-app -> event-broker -> route-worker -> shipping-app 504)
  longMultiSvcLines.push('2026-11-20T13:00:49.100Z INFO  service=shipping-app component=Http traceId=f-0156 event=request_started message="Запрошен расчёт маршрута" method="POST" path="/routes/calculate" jobId="job-300"');
  longMultiSvcLines.push('2026-11-20T13:00:49.200Z INFO  service=shipping-app component=EventPublisher traceId=f-0156 event=message_published message="Событие отправлено в очередь" messageId="route-300" jobId="job-300" schemaVersion=2 topic="route-requests"');
  longMultiSvcLines.push('2026-11-20T13:00:49.300Z INFO  service=event-broker component=Delivery traceId=f-0157 event=message_delivered message="Событие доставлено обработчику" messageId="route-300" jobId="job-300" topic="route-requests"');
  longMultiSvcLines.push('2026-11-20T13:00:49.400Z ERROR service=route-worker component=Deserializer traceId=f-0157 event=message_decode_failed message="Версия схемы не поддерживается обработчиком" messageId="route-300" jobId="job-300" schemaVersion=2 supportedVersion=1 exception="UnsupportedSchemaVersionException"');
  longMultiSvcLines.push('2026-11-20T13:00:49.500Z WARN  service=event-broker component=Delivery traceId=f-0157 event=message_dead_lettered message="Событие перемещено в очередь необработанных" messageId="route-300" jobId="job-300"');
  longMultiSvcLines.push('2026-11-20T13:00:51.600Z ERROR service=shipping-app component=RouteClient traceId=f-0156 event=result_timeout message="Результат расчёта не получен" jobId="job-300" timeoutMs=2000');
  longMultiSvcLines.push('2026-11-20T13:00:51.700Z ERROR service=shipping-app component=Http traceId=f-0156 event=request_completed message="Не удалось дождаться расчёта маршрута" jobId="job-300" status=504');
  for (let i = 498; i <= 1000; i++) {
    longMultiSvcLines.push('2026-11-20T13:01:10.000Z INFO  service=shipping-app component=Http traceId=ok-' + i + ' event=request_completed message="Запрос обработан" path="/shipments" status=200');
  }
  const longMultiRes = Analyzer.analyzeLog(longMultiSvcLines.join('\n'), { fileName: 'case_24_1000.txt' });
  assert(
    longMultiRes.status === 'root_cause_found' &&
    longMultiRes.rootCause.ruleId === 'event_schema_mismatch' &&
    longMultiRes.rootCause.lineNumber === 482 &&
    longMultiRes.rootCause.lineNumber !== 122,
    'Long 1000-line multi-service cascade failed: got line #' + (longMultiRes.rootCause && longMultiRes.rootCause.lineNumber) + ', rule=' + (longMultiRes.rootCause && longMultiRes.rootCause.ruleId)
  );
  assert(
    longMultiRes.component.affectedDownstream.indexOf('route-worker/Deserializer') !== -1 &&
    longMultiRes.component.affectedDownstream.indexOf('event-broker/Delivery') !== -1 &&
    longMultiRes.component.affectedDownstream.indexOf('shipping-app/Http') !== -1,
    'Long multi-service cascade missing downstream services: ' + JSON.stringify(longMultiRes.component.affectedDownstream)
  );
  assertMonotonicChain(longMultiRes, 'case_24_1000.txt');

  // 3.24 Длинный здоровый лог ТОЛЬКО с необязательной самовосстановившейся ошибкой метрик (affectsRequests=false) -> Сбой не обнаружен!
  extraTestsChecked++;
  const healthyWithOptionalBlip = [
    '2026-11-20T13:00:00.100Z INFO  service=shipping-app component=Startup traceId=- event=application_started message="Сервис запущен"',
    '2026-11-20T13:00:12.100Z WARN  service=shipping-app component=Metrics traceId=- event=metrics_delivery_delayed message="Внешний сборщик метрик временно недоступен"',
    '2026-11-20T13:00:12.200Z ERROR service=shipping-app component=Metrics traceId=- event=metrics_push_failed message="Не удалось отправить необязательные метрики" exception="SocketTimeoutException" affectsRequests=false',
    '2026-11-20T13:00:12.300Z INFO  service=shipping-app component=Metrics traceId=- event=metrics_push_completed message="Повторная отправка метрик завершена"',
    '2026-11-20T13:00:15.000Z INFO  service=shipping-app component=Http traceId=r-10 event=request_completed message="ОК" path="/shipments" status=200'
  ].join('\n');
  const healthyOptRes = Analyzer.analyzeLog(healthyWithOptionalBlip, { fileName: 'healthy_opt_metrics.log' });
  assert(healthyOptRes.status === 'no_failure', 'Healthy log with affectsRequests=false recovered metrics must be no_failure, got ' + healthyOptRes.status);

  // 3.25 Ранняя успешная миграция на старте (#2) НЕ перебивает ломающую миграцию в середине длинного лога (#5)!
  extraTestsChecked++;
  const twoMigrationsLog = [
    '2026-11-20T10:00:00Z INFO  service=users component=MigrationRunner event=migration_started script="V1__init.sql"',
    '2026-11-20T10:00:01Z INFO  service=users component=MigrationRunner event=migration_completed message="Init schema completed"',
    '2026-11-20T10:05:00Z INFO  service=users component=Http traceId=u-1 event=request_completed status=200',
    '2026-11-20T10:10:00Z INFO  service=users component=MigrationRunner event=migration_started script="V2__drop_legacy_email.sql"',
    '2026-11-20T10:10:01Z INFO  service=users component=MigrationRunner event=migration_completed message="ALTER TABLE users DROP COLUMN email"',
    '2026-11-20T10:10:02Z ERROR service=users component=DbClient traceId=u-2 message="ERROR: column \'email\' does not exist" sqlState="42703"',
    '2026-11-20T10:10:02Z ERROR service=users component=Http traceId=u-2 message="500 Internal Server Error" status=500'
  ].join('\n');
  const twoMigRes = Analyzer.analyzeLog(twoMigrationsLog, { fileName: 'two_migrations.log' });
  assert(twoMigRes.rootCause && twoMigRes.rootCause.lineNumber === 5, 'Must pick latest breaking migration #5, got #' + (twoMigRes.rootCause && twoMigRes.rootCause.lineNumber));

  // 3.26 Активация фича-флага вызвала NullPointerException в новом коде
  extraTestsChecked++;
  const flagCrashLog = [
    '2026-12-01T10:00:00Z INFO  service=pricing component=FeatureFlags event=flag_updated flag="promo_v2" enabled=true message="Включён новый расчёт скидок"',
    '2026-12-01T10:00:01Z ERROR service=pricing component=PricingEngine traceId=p-1 flag="promo_v2" exception="NullPointerException" message="Cannot invoke discount() on null tier"',
    '2026-12-01T10:00:01Z ERROR service=pricing component=Http traceId=p-1 status=500 message="Внутренняя ошибка сервера"'
  ].join('\n');
  const flagRes = Analyzer.analyzeLog(flagCrashLog, { fileName: 'flag_regression.log' });
  assert(flagRes.rootCause && flagRes.rootCause.ruleId === 'feature_flag_regression' && flagRes.rootCause.lineNumber === 1, 'Feature flag regression failed');

  // 3.27 Занижение лимита пула в конфигурации (oldMaxConnections=50 -> newMaxConnections=1)
  extraTestsChecked++;
  const badLimitLog = [
    '2026-12-01T10:00:00Z INFO  service=orders component=Config event=config_applied oldMaxConnections=50 newMaxConnections=1 message="Обновлены настройки пула БД"',
    '2026-12-01T10:00:02Z ERROR service=orders component=DbPool traceId=o-1 event=connection_acquire_timeout message="Время ожидания свободного подключения истекло"',
    '2026-12-01T10:00:02Z ERROR service=orders component=Http traceId=o-1 status=500 message="Внутренняя ошибка сервера"'
  ].join('\n');
  const badLimRes = Analyzer.analyzeLog(badLimitLog, { fileName: 'bad_limit.log' });
  assert(badLimRes.rootCause && badLimRes.rootCause.ruleId === 'config_bad_limit' && badLimRes.rootCause.lineNumber === 1, 'Bad config limit detector failed');

  // 3.28 Межсервисная деградация: медленный SQL (WARN Full Table Scan) в inventory-service -> SocketTimeoutException в checkout-service -> 504
  extraTestsChecked++;
  const slowDownstreamLog = [
    '2026-12-01T11:00:00.000Z INFO  service=checkout-service component=Http traceId=tx-9 message="POST /checkout"',
    '2026-12-01T11:00:04.800Z WARN  service=inventory-service component=DbClient traceId=tx-9 event=full_table_scan durationMs=4800 message="Full table scan on stock_items: missing index"',
    '2026-12-01T11:00:05.000Z ERROR service=checkout-service component=InventoryClient traceId=tx-9 dependency="inventory-service" exception="SocketTimeoutException" message="Превышено время ожидания ответа от inventory-service"',
    '2026-12-01T11:00:05.100Z ERROR service=api-gateway component=Http traceId=tx-9 status=504 message="504 Gateway Timeout"'
  ].join('\n');
  const slowDsRes = Analyzer.analyzeLog(slowDownstreamLog, { fileName: 'slow_downstream.log' });
  assert(slowDsRes.rootCause && slowDsRes.rootCause.ruleId === 'db_slow_query_lock' && slowDsRes.rootCause.lineNumber === 2, 'Slow downstream SQL must beat caller timeout: got #' + (slowDsRes.rootCause && slowDsRes.rootCause.lineNumber));

  // 3.29 Cache Stampede (массовый сброс кэша -> исчерпание пула БД)
  extraTestsChecked++;
  const stampedeLog = [
    '2026-12-01T12:00:00Z WARN  service=catalog component=RedisCache event=cache_flushed message="Сброшен кеш каталога товаров"',
    '2026-12-01T12:00:02Z ERROR service=catalog component=DbPool traceId=c-1 message="Connection pool exhausted waiting for idle connection"',
    '2026-12-01T12:00:02Z ERROR service=catalog component=Http traceId=c-1 status=503 message="Service Unavailable"'
  ].join('\n');
  const stampedeRes = Analyzer.analyzeLog(stampedeLog, { fileName: 'cache_stampede.log' });
  assert(stampedeRes.rootCause && stampedeRes.rootCause.ruleId === 'cache_stampede' && stampedeRes.rootCause.lineNumber === 1, 'Cache stampede detector failed');

  // 3.30 Docker Compose / Kubernetes формат `pod-name | <ISO> <LEVEL> ...`
  extraTestsChecked++;
  const dockerLog = [
    'api-gateway-1   | 2026-12-01T13:00:00Z INFO  req=d-1 POST /pay',
    'payment-svc-1   | 2026-12-01T13:00:01Z ERROR req=d-1 ECONNREFUSED 10.0.0.12:5432 postgres unavailable',
    'api-gateway-1   | 2026-12-01T13:00:02Z ERROR req=d-1 upstream error calling payment-svc-1 -> 502 Bad Gateway'
  ].join('\n');
  const dockerRes = Analyzer.analyzeLog(dockerLog, { fileName: 'docker_compose.log' });
  assert(dockerRes.status === 'root_cause_found' && dockerRes.component.name === 'payment-svc-1' && dockerRes.rootCause.lineNumber === 2, 'Docker Compose log format failed');

  // 3.31 Pino (числовые уровни level=50, epoch ms) + ECS вложенный JSON
  extraTestsChecked++;
  const pinoEcsLog = [
    '{"level":30,"time":1733054400000,"service":{"name":"orders-api"},"trace":{"id":"tr-88"},"msg":"Request started"}',
    '{"level":50,"time":1733054401000,"service":{"name":"db-writer"},"trace":{"id":"tr-88"},"error":{"type":"OutOfMemoryError","message":"Java heap space exhausted"}}',
    '{"level":50,"time":1733054402000,"service":{"name":"orders-api"},"trace":{"id":"tr-88"},"http":{"status":500},"msg":"Internal Server Error"}'
  ].join('\n');
  const pinoRes = Analyzer.analyzeLog(pinoEcsLog, { fileName: 'pino_ecs.ndjson' });
  assert(pinoRes.status === 'root_cause_found' && pinoRes.component.name === 'db-writer' && pinoRes.rootCause.ruleId === 'oom_memory' && pinoRes.confidence >= 95,
    'Pino/ECS JSON test failed: ' + JSON.stringify({ st: pinoRes.status, comp: pinoRes.component, conf: pinoRes.confidence }));

  // Ошибка параллельного запроса не является частью цепочки лишь из-за близкого времени.
  extraTestsChecked++;
  const parallelLog = [
    '2026-12-01T10:00:00Z ERROR [DbPool] req_id=a Connection pool exhausted',
    '2026-12-01T10:00:01Z ERROR [Gateway] req_id=b upstream request failed HTTP 503'
  ].join('\n');
  const parallel = Analyzer.analyzeLog(parallelLog);
  assert(parallel.rootCause && parallel.rootCause.lineNumber === 1 &&
    parallel.causalChain.length === 1 &&
    parallel.antiNaiveComparison.summary.indexOf('не подтверждена') !== -1,
    'Parallel request was reported as part of the cascade');
  const sameRequest = Analyzer.analyzeLog(parallelLog.replace('req_id=b', 'req_id=a'));
  assert(sameRequest.causalChain.some(function (step) { return step.lineNumber === 2; }),
    'A one-character request ID must still link both records');

  // Таймаут с другим значением не подтверждает связь с изменением настройки.
  extraTestsChecked++;
  const unrelatedTimeout = Analyzer.analyzeLog([
    '2026-12-01T10:00:00Z INFO service=pay component=Config event=config_reload_applied message="Timeout changed" oldTimeoutMs=5000 newTimeoutMs=100',
    '2026-12-01T10:00:01Z ERROR service=pay component=Client traceId=a1 event=timeout message="SocketTimeoutException" timeoutMs=5000'
  ].join('\n'));
  assert(unrelatedTimeout.rootCause && unrelatedTimeout.rootCause.ruleId !== 'config_bad_timeout',
    'An unrelated timeout was attributed to a config change');

  // Плотный лог с одним ID запроса проверяет индекс графа, а не только быстрый путь INFO.
  extraTestsChecked++;
  const denseLog = Array.from({ length: 2500 }, function (_, index) {
    return '2026-12-01T10:00:00Z ERROR [node-' + (index % 4) + '] req_id=shared-42 ' +
      (index === 0 ? 'Connection pool exhausted' : 'upstream request failed HTTP 503');
  }).join('\n');
  const dense = Analyzer.analyzeLog(denseLog);
  assert(dense.rootCause && dense.rootCause.lineNumber === 1 &&
    dense.rootCause.ruleId === 'db_pool_exhausted' && dense.meta.analysisTimeMs < 1200,
    'Dense shared-ID analysis failed or was too slow: ' + dense.meta.analysisTimeMs + ' ms');

  extraTestsChecked++;
  const viewer = Analyzer.analyzeForViewer('INFO [api] ready\r\n\r\nERROR [db] Connection pool exhausted', 'viewer.log');
  assert(viewer.report.meta.fileName === 'viewer.log' && viewer.lineLevels.length === 3 &&
    Analyzer.VIEWER_LEVELS[viewer.lineLevels[0]] === 'INFO' &&
    Analyzer.VIEWER_LEVELS[viewer.lineLevels[1]] === 'UNKNOWN' &&
    Analyzer.VIEWER_LEVELS[viewer.lineLevels[2]] === 'ERROR',
    'Viewer level indexes must preserve original line numbering including empty lines');

  // Инвариантность к переименованию файла и замене traceId (требование обновлённого ТЗ)
  extraTestsChecked++;
  Samples.DEMO_CASES.slice(0, 3).forEach(function (c) {
    const baseOut = Analyzer.analyzeLog(c.content, { fileName: c.fileName });
    const mutatedContent = c.content.replace(/traceId=([a-z]-\d+)/g, 'traceId=mut-$1');
    const mutOut = Analyzer.analyzeLog(mutatedContent, { fileName: 'renamed_random_incident.txt' });
    assert(
      mutOut.status === baseOut.status &&
      mutOut.rootCause.ruleId === baseOut.rootCause.ruleId &&
      mutOut.rootCause.lineNumber === baseOut.rootCause.lineNumber &&
      mutOut.component.name === baseOut.component.name,
      'Invariance failed for ' + c.fileName
    );
  });

  // Реальные форматы из RCAEval (Online Boutique: ASP.NET info+OverflowException, Python Traceback + gRPC Unavailable, BindException)
  extraTestsChecked++;
  const rcaAspNetRes = Analyzer.analyzeLog([
    'cartservice | 2024-11-22T03:03:28Z info: Grpc.AspNetCore.Server.ServerCallHandler[7]',
    '      Error status code \'FailedPrecondition\' with detail \'Can\'t access cart storage. System.OverflowException: Value was either too large or too small for an Int32.',
    'frontend | 2024-11-22T03:03:29Z request error'
  ].join('\n'), { fileName: 'rcaeval_cart.log' });
  assert(rcaAspNetRes.status === 'root_cause_found' && rcaAspNetRes.component.name === 'cartservice' && rcaAspNetRes.rootCause.ruleId === 'code_runtime_exception',
    'RCAEval ASP.NET OverflowException failed: ' + JSON.stringify({ comp: rcaAspNetRes.component, rule: rcaAspNetRes.rootCause }));

  extraTestsChecked++;
  const rcaGrpcPyRes = Analyzer.analyzeLog([
    'emailservice | 2024-11-18T05:47:13Z Traceback (most recent call last):',
    '  File "/email_server/email_server.py", line 199, in <module>',
    '    start(dummy_mode = True)',
    'TypeError: add_HealthServicer_to_server() missing 1 required positional argument: \'server\'',
    'checkoutservice | 2024-11-18T05:47:14Z failed to send order confirmation to "user@example.net": rpc error: code = Unavailable desc = upstream connect error or disconnect/reset before headers'
  ].join('\n'), { fileName: 'rcaeval_email.log' });
  assert(rcaGrpcPyRes.status === 'root_cause_found' && rcaGrpcPyRes.component.name === 'emailservice' && rcaGrpcPyRes.rootCause.ruleId === 'code_runtime_exception',
    'RCAEval Python+gRPC failed: ' + JSON.stringify({ comp: rcaGrpcPyRes.component, rule: rcaGrpcPyRes.rootCause }));

  extraTestsChecked++;
  const rcaBindRes = Analyzer.analyzeLog([
    'adservice | 2024-11-18T05:17:45Z Exception in thread "main" java.io.IOException: Failed to bind to address 0.0.0.0/0.0.0.0:15000',
    '  at io.grpc.netty.NettyServer.start(NettyServer.java:333)',
    '  Caused by: java.net.BindException: Address in use',
    'frontend | 2024-11-18T05:17:46Z failed to retrieve ads'
  ].join('\n'), { fileName: 'rcaeval_bind.log' });
  assert(rcaBindRes.status === 'root_cause_found' && rcaBindRes.component.name === 'adservice' && rcaBindRes.rootCause.ruleId === 'port_in_use',
    'RCAEval BindException failed: ' + JSON.stringify({ comp: rcaBindRes.component, rule: rcaBindRes.rootCause }));

  // Реальные форматы из LogHub (OpenStack префикс имени файла, Hadoop [thread] pkg.ClassName:)
  extraTestsChecked++;
  const openStackRes = Analyzer.analyzeLog([
    'nova-api.log.1.2017-05-16_13:53:08 2017-05-16 00:00:00.008 25746 INFO nova.osapi_compute.wsgi.server [req-38101a0b] 10.11.10.1 "GET /v2 HTTP/1.1" status: 200',
    'nova-api.log.1.2017-05-16_13:53:08 2017-05-16 00:00:01.008 25746 INFO nova.osapi_compute.wsgi.server [req-38101a0c] 10.11.10.1 "GET /v2 HTTP/1.1" status: 200'
  ].join('\n'), { fileName: 'openstack.log' });
  assert(openStackRes.status === 'no_failure' && openStackRes.meta.stats.levelCounts.UNKNOWN === 0,
    'LogHub OpenStack parsing failed: ' + JSON.stringify(openStackRes.meta.stats.levelCounts));

  extraTestsChecked++;
  const hadoopRes = Analyzer.analyzeLog([
    '2015-10-18 18:04:11,034 INFO [main] org.apache.hadoop.mapreduce.v2.app.MRAppMaster: Created MRAppMaster',
    '2015-10-18 18:05:27,570 ERROR [IPC Server handler 13 on 62270] org.apache.hadoop.mapred.TaskAttemptListenerImpl: Task failed: java.net.NoRouteToHostException: No Route to Host'
  ].join('\n'), { fileName: 'hadoop.log' });
  assert(hadoopRes.status === 'root_cause_found' && hadoopRes.component.name === 'TaskAttemptListenerImpl' && hadoopRes.rootCause.ruleId === 'dns_network',
    'LogHub Hadoop class extraction failed: ' + JSON.stringify({ comp: hadoopRes.component, rule: hadoopRes.rootCause }));

  const report = {
    benchmarkSummary: bench.summary,
    totalChecksRun: bench.results.length + realFilesChecked + extraTestsChecked,
    realFilesChecked: realFilesChecked,
    extraTestsChecked: extraTestsChecked,
    stress10kTimeMs: bigRes.meta.analysisTimeMs,
    failures: failures,
    allPassed: failures.length === 0
  };

  if (isNode) {
    console.log(JSON.stringify(report, null, 2));
    if (!report.allPassed) process.exit(1);
  } else {
    window.__LOG_RCA_TEST_REPORT__ = report;
  }
})();
