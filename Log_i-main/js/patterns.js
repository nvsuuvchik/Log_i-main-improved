/**
 * LogRCA — Bilingual (RU + EN) Root-Cause, Precursor, Symptom & Noise Pattern Catalog (v3)
 * Зона ответственности в команде: Артём (Engine) + Настикс (Анализ паттернов и калибровка правил)
 *
 * Покрывает 22 класса реальных продакшн-инцидентов (микросервисы, БД, ОС, сеть, память, сертификаты,
 * очереди, конкурентность, схемы данных, реплики read-only, рассинхронизация часов и др.).
 */
(function (global) {
  'use strict';

  const root = (global.LogRCA = global.LogRCA || {});

  const ROOT_CAUSE_RULES = [
    {
      id: 'disk_inodes_exhausted',
      category: 'Файловая система / Inodes',
      title: 'Исчерпание индексных дескрипторов (inodes) на диске при наличии свободного места',
      originWeight: 58,
      precursorRegexes: [
        /freeinodes\s*=\s*(?:[0-9]|1[0-9]|20)\b/i,
        /не\s+удаляется\s+после\s+отправки/i
      ],
      causeRegexes: [
        /freeinodes\s*=\s*0\b/i,
        /(?:no\s+inodes|out\s+of\s+inodes|inodes?\s+exhausted|исчерпан\w*\s+inod)/i
      ],
      recommendation: 'Удалить накопленные временные файлы, настроить автоматическую очистку после обработки и мониторинг freeInodes.'
    },
    {
      id: 'readonly_mode',
      category: 'Инфраструктура / Read-Only режим',
      title: 'Перевод БД/хранилища или файловой системы в режим «только чтение» (Read-Only)',
      originWeight: 57,
      precursorRegexes: [
        /(?:failover|promoted|switched\s+to\s+replica|переключен\w*\s+на\s+реплик)/i
      ],
      causeRegexes: [
        /\berofs\b|read-only\s+file\s*system|файловая\s+система\s+только\s+для\s+чтения/i,
        /cannot\s+execute\s+\w+\s+in\s+a\s+read-only\s+transaction|sqlstate\s*[=:]\s*["']?25006["']?/i,
        /readonly\s+you\s+can'?t\s+write\s+against\s+a\s+read\s+only\s+replica|запись\s+в\s+read-?only\s+реплику\s+запрещена/i
      ],
      recommendation: 'Проверить точку подключения после фейловера (направить запись на primary/master-узел вместо read-only реплики) или перемонтировать ФС.'
    },
    {
      id: 'disk_full',
      category: 'Инфраструктура / Диск',
      title: 'Нехватка свободного места на диске (ENOSPC)',
      originWeight: 56,
      precursorRegexes: [
        /(?:disk|volume|storage|partition|диск\w*|раздел\w*).{0,45}(?:usage|used|space|заполн|свободн\w*\s+мест|мало\s+свободн)/i,
        /на\s+диске\s+осталось\s+мало\s+свободного\s+места/i
      ],
      causeRegexes: [
        /no\s+space\s+left\s+on\s+device|\benospc\b|disk\s+(?:is\s+)?full|out\s+of\s+disk\s+space|quota\s+exceeded.*disk/i,
        /(?:недостаточно|нет|закончилось)\s+(?:свободного\s+)?места\s+на\s+диске|диск\s+переполнен/i,
        /failed\s+to\s+(?:write|flush|append)\s+(?:wal|segment|log|file).{0,40}(?:space|disk|full|места)/i
      ],
      recommendation: 'Освободить дисковое пространство (очистить архивы/временные файлы), настроить ротацию и алертинг по свободному месту.'
    },
    {
      id: 'fd_exhausted',
      category: 'ОС / Дескрипторы и сокеты',
      title: 'Исчерпание лимита открытых файловых дескрипторов / сокетов (EMFILE)',
      originWeight: 57,
      precursorRegexes: [
        /fd_usage_high|высокое\s+количество\s+открытых\s+дескрипторов/i,
        /(?:open\s+files|file\s+descriptors|дескриптор).{0,30}(?:high|limit|near|9\d%)/i
      ],
      causeRegexes: [
        /too\s+many\s+open\s+files|\bemfile\b|\benfile\b|file\s+descriptor\s+limit/i,
        /socket_open_failed.{0,50}(?:too\s+many\s+open\s+files|emfile)/i,
        /исчерпан\w*\s+лимит\s+(?:открытых\s+)?(?:файлов|дескрипторов|сокетов)/i
      ],
      recommendation: 'Переиспользовать HTTP-клиент с пулом соединений (keepAlive=true), закрывать открытые сокеты/файлы и увеличить лимит ulimit -n.'
    },
    {
      id: 'oom_memory',
      category: 'Память / Ресурсы',
      title: 'Нехватка оперативной памяти (OutOfMemoryError / OOMKilled)',
      originWeight: 56,
      precursorRegexes: [
        /gc_overhead|сборщик\s+мусора\s+работает\s+непрерывно/i,
        /(?:heap|memory|ram|gc|памят\w*).{0,40}(?:8\d%|9\d%|high|pressure|pause|leak|утечк|высокое\s+потреблен|почти\s+не\s+освобождается)/i
      ],
      causeRegexes: [
        /out\s*of\s*memory|outofmemoryerror|oom[-_ ]?kill(?:ed)?|exit\s+code\s+137|memory\s+limit\s+exceeded|cannot\s+allocate\s+memory|java\s+heap\s+space|allocation_failed|allocation\s+failed/i,
        /не\s+удалось\s+выделить\s+память|нехватка\s+памяти|переполнение\s+памяти|исчерпана\s+память|критическая\s+ошибка\s+памяти/i
      ],
      recommendation: 'Ограничить размер буферов/кеша (maxEntries, TTL, валидация входных файлов) и увеличить лимит heap/памяти контейнера.'
    },
    {
      id: 'cpu_stackoverflow',
      category: 'Код / Переполнение стека',
      title: 'Бесконечная рекурсия или переполнение стека вызовов (StackOverflowError)',
      originWeight: 56,
      precursorRegexes: [],
      causeRegexes: [
        /stackoverflowerror|maximum\s+call\s+stack\s+size\s+exceeded|recursionerror:\s*maximum\s+recursion\s+depth|переполнение\s+стека|бесконечн\w+\s+рекурси/i
      ],
      recommendation: 'Устранить циклическую зависимость/бесконечную рекурсию при сериализации или вычислении.'
    },
    {
      id: 'db_integer_overflow',
      category: 'База данных / Схема',
      title: 'Переполнение 32-битного целочисленного типа/счётчика БД (INT4 / integer out of range)',
      originWeight: 57,
      precursorRegexes: [
        /int4\s*\(signed\s*32-bit\)|currentseq\s*=\s*214748364\d/i
      ],
      causeRegexes: [
        /integer\s+out\s+of\s+range|bigint\s+out\s+of\s+range|numeric\s+value\s+out\s+of\s+range|sqlstate\s*[=:]\s*["']?22003["']?/i,
        /переполнение\s+(?:сч[её]тчика|последовательности|типа\s+int|integer)/i
      ],
      recommendation: 'Перевести первичный ключ и sequence таблицы с INT4 (32-bit) на BIGINT / INT8 (64-bit) и мониторить заполнение последовательностей.'
    },
    {
      id: 'db_deadlock',
      category: 'База данных / Блокировки',
      title: 'Взаимная блокировка транзакций в базе данных (Deadlock)',
      originWeight: 56,
      precursorRegexes: [
        /lock\s+wait|waiting\s+for\s+lock|ожидан\w+\s+блокировк/i
      ],
      causeRegexes: [
        /deadlock\s+(?:detected|found)|ora-00060|sqlstate\s*[=:]\s*["']?(?:40p01|40001)["']?|взаимн\w+\s+блокировк\w*\s+(?:транзакц|в\s+бд|таблиц)?/i
      ],
      recommendation: 'Упорядочить захват блокировок строк/таблиц в одинаковом порядке во всех транзакциях и сократить время удержания транзакций.'
    },
    {
      id: 'db_slow_query_lock',
      category: 'База данных / Деградация запросов',
      title: 'Медленный SQL-запрос (Full Table Scan / отсутствие индекса / блокировка строк)',
      originWeight: 56,
      precursorRegexes: [
        /index_dropped|индекс\s+удалён|missing\s+index|отсутств\w+\s+индекс/i
      ],
      causeRegexes: [
        /full\s+table\s+scan|seq\s+scan\s+on|full_table_scan|missing_index|statement\s+timeout|canceling\s+statement\s+due\s+to\s+statement\s+timeout|sqlstate\s*[=:]\s*["']?57014["']?|lock\s+wait\s+timeout\s+exceeded|query_timeout/i,
        /полное\s+сканирование\s+таблиц|отсутств\w+\s+индекс\w*|превышен\s+таймаут\s+(?:выполнения\s+)?sql|длительная\s+блокировка\s+(?:таблиц|строк)/i
      ],
      recommendation: 'Добавить составной индекс под условия WHERE/ORDER BY, проанализировать EXPLAIN ANALYZE и ограничить statement_timeout.'
    },
    {
      id: 'gc_pause_freeze',
      category: 'Среда выполнения / GC Pause',
      title: 'Длительная пауза сборки мусора (Stop-The-World GC Pause / зависание процесса)',
      originWeight: 55,
      precursorRegexes: [
        /heap\s+(?:usage|occupancy).{0,20}(?:9\d%|critical)/i
      ],
      causeRegexes: [
        /stop[- ]the[- ]world|gc_pause|full\s+gc.{0,35}(?:pause|took|duration|ms|sec)|gc\s+pause.{0,25}(?:\d{4,}ms|[2-9]\d*s)/i,
        /длительн\w+\s+пауз\w*\s+сборк\w*\s+мусора|зависание\s+jvm|пауза\s+gc\s+превысила/i
      ],
      recommendation: 'Уменьшить объём аллокаций, настроить G1GC/ZGC и увеличить лимит heap-памяти контейнера.'
    },
    {
      id: 'db_deadlock_schema',
      category: 'База данных / Схема',
      title: 'Несовместимость схемы БД (ошибка миграции или отсутствующая колонка/таблица)',
      originWeight: 55,
      precursorRegexes: [
        /migration_started|migration_completed|alter\s+table.{0,40}(?:rename|drop)/i
      ],
      causeRegexes: [
        /(?:relation|table|column|таблиц[аы]|колонк[аи])\s+["'`]?[\w.-]+["'`]?\s+(?:does\s+not\s+exist|not\s+found|не\s+существ|не\s+найден)/i,
        /sqlstate\s*[=:]\s*["']?(?:42703|42p01)["']?/i,
        /(?:migration\s+failed|schema\s+mismatch|constraint\s+violation|duplicate\s+key|foreign\s+key\s+violation|ошибка\s+миграц)/i
      ],
      recommendation: 'Синхронизировать миграции схемы БД с версией кода (использовать expand-and-contract миграции без мгновенного переименования/удаления колонок).'
    },
    {
      id: 'db_pool_exhausted',
      category: 'База данных / Пул',
      title: 'Исчерпание пула подключений к базе данных',
      originWeight: 55,
      precursorRegexes: [
        /waiting_for_connection|свободных\s+подключений\s+нет/i,
        /(?:connection\s+pool|db\s+pool|hikari|пул\w*\s+подключ\w*).{0,40}(?:high|near|warning|8\d%|9\d%|4\d\/\d+|slow|waiting|заполн|нагруз)/i,
        /slow\s+query|медленн\w+\s+запрос/i
      ],
      causeRegexes: [
        /connection_acquire_timeout|время\s+ожидания\s+свободного\s+подключения\s+истекло/i,
        /(?:connection\s+pool|db[-_ ]?pool|hikari|pgbouncer|пул\w*\s+подключ\w*).{0,50}(?:exhausted|depleted|full|timeout|starv|failed\s+to\s+acquire|исчерпан|переполн|занят)/i,
        /(?:исчерпан|переполн\w*|таймаут)\s+(?:пул\w*\s+(?:подключ\w*|соединен\w*))/i,
        /too\s+many\s+connections|max_connections\s+exceeded|слишком\s+много\s+подключ/i,
        /unable\s+to\s+acquire\s+(?:jdbc\s+)?connection|timeout\s+waiting\s+for\s+idle\s+connection|connection\s+is\s+not\s+available/i
      ],
      recommendation: 'Устранить утечку незакрытых соединений или оптимизировать долгие SQL-запросы, удерживающие пул.'
    },
    {
      id: 'db_connection_failed',
      category: 'База данных',
      title: 'Потеря связи с базой данных / отказ или таймаут СУБД',
      originWeight: 53,
      precursorRegexes: [
        /(?:postgres|mysql|database|бд).{0,40}(?:reconnect|latency|lag|replication|задержк|переподключ)/i
      ],
      causeRegexes: [
        /(?:postgres|postgresql|mysql|mariadb|mongodb|clickhouse|database|db[-_ ]?(?:host|server|node|primary|client)?|баз[аеуы]\s+данных|(?:^|[^а-яё])бд(?:$|[^а-яё])).{0,55}(?:connection\s+refused|unreachable|down|closed|reset|lost|failed|timeout|timed\s+out|недоступ|не\s+отвечает|разорв|закрыт|отказ|таймаут)/i,
        /(?:ошибка|таймаут|потер[яи]|отказ|сбой|нет\s+связи|разрыв).{0,35}(?:подключ\w*\s+к\s+|соединен\w*\s+с\s+|запрос\w*\s+к\s+)?(?:бд|баз[аеуы]\s+данных|postgres|mysql|mongodb|clickhouse|database|субд)/i,
        /(?:could\s+not\s+connect\s+to\s+server|operationalerror|psycopg2\.operationalerror|jdbcconnectionexception|sqltransientconnectionexception|sqlstate\[08|econnrefused.*(?:5432|3306|27017)|sql\s+syntax\s+error|ошибка\s+выполнения\s+sql)/i,
        /database\s+system\s+is\s+(?:shutting\s+down|in\s+recovery)/i
      ],
      recommendation: 'Проверить доступность узла БД, сетевые правила, таймауты и состояние процесса СУБД.'
    },
    {
      id: 'race_condition_integrity',
      category: 'Конкурентность / Целостность данных',
      title: 'Состояние гонки (Race Condition) и нарушение целостности данных',
      originWeight: 56,
      precursorRegexes: [
        /newavailable\s*=\s*-\d+/i
      ],
      causeRegexes: [
        /negative_stock_detected|отрицательный\s+остаток|нарушение\s+целостности\s+данных/i,
        /race\s+condition|data\s+integrity\s+violation|optimisticlockexception|concurrent\s+modification|состояние\s+гонки/i
      ],
      recommendation: 'Использовать атомарное условное обновление в БД (UPDATE ... WHERE available >= qty), пессимистическую (SELECT FOR UPDATE) или оптимистическую блокировку.'
    },
    {
      id: 'thread_pool_starvation',
      category: 'Конкурентность / Пул потоков',
      title: 'Голодание / взаимная блокировка общего пула потоков (Thread-Pool Starvation)',
      originWeight: 55,
      precursorRegexes: [
        /subtask_submitted|в\s+тот\s+же\s+пул.{0,40}future\.get/i,
        /(?:thread\s+pool|worker\s+pool|active\s+workers).{0,35}(?:high|saturated|busy|занят)/i
      ],
      causeRegexes: [
        /subtask_timeout|истекло\s+время\s+ожидания\s+подзадачи\s+из\s+пула/i,
        /(?:thread\s+pool\s+(?:exhausted|starvation)|rejectedexecutionexception|no\s+available\s+workers|worker\s+starvation|lock\s+timeout|mutex\s+deadlock|пул\s+потоков\s+исчерпан|нет\s+свободных\s+воркеров)/i
      ],
      recommendation: 'Разделить пулы потоков для родительских задач и подзадач (или использовать неблокирующее асинхронное исполнение вместо Future.get в общем пуле).'
    },
    {
      id: 'retry_storm',
      category: 'Устойчивость / Повторные запросы',
      title: 'Шторм повторных запросов (Retry Storm) из-за мгновенных ретраев без задержки (backoffMs=0)',
      originWeight: 55,
      precursorRegexes: [
        /backoffms\s*=\s*0\b/i,
        /reco_timeout|кратковременный\s+всплеск\s+gc/i
      ],
      causeRegexes: [
        /reco_overloaded|слишком\s+много\s+одновременных\s+соединений|мгновенных\s+ретраев|retry\s+storm/i
      ],
      recommendation: 'Включить экспоненциальный backoff с джиттером (jitter), ограничить число ретраев и добавить circuit breaker перед зависимым сервисом.'
    },
    {
      id: 'clock_skew',
      category: 'Инфраструктура / Синхронизация времени',
      title: 'Рассинхронизация системного времени (NTP Clock Skew)',
      originWeight: 55,
      precursorRegexes: [
        /ntp.{0,30}(?:offset|drift|unreachable)|рассинхронизац\w*\s+часов/i
      ],
      causeRegexes: [
        /token\s+used\s+before\s+issued|jwt\s+not\s+valid\s+yet|nbf\s+is\s+in\s+the\s+future|iat\s+is\s+in\s+the\s+future|clock\s+skew|рассинхронизац\w*\s+времен/i
      ],
      recommendation: 'Проверить службу синхронизации времени (chrony / NTP) на узлах кластера и допустить небольшой clockSkew (30–60 с) при проверке JWT.'
    },
    {
      id: 'tls_cert_expired',
      category: 'Безопасность / Сертификаты',
      title: 'Истёк срок действия или ошибка проверки сертификата (TLS / подписи токенов)',
      originWeight: 55,
      precursorRegexes: [
        /rotation_skipped|обновление\s+ключа\s+пропущено|autorotate\s*=\s*false/i,
        /(?:cert|certificate|сертификат\w*).{0,35}(?:expir|истек)/i
      ],
      causeRegexes: [
        /certificateexpiredexception|x509:\s*certificate|sslcertverificationerror|cert_has_expired|pkix\s+path\s+building\s+failed|unable\s+to\s+find\s+valid\s+certification\s+path|hostname\s+mismatch/i,
        /(?:certificate|cert|ssl|tls|сертификат\w*).{0,45}(?:expired|verify\s+failed|handshake\s+fail|untrusted|invalid|revoked|unknown\s+authority|ист[её]к|недействител|ошибка\s+проверки)/i,
        /(?:срок\w*\s+действия\s+сертификат\w*\s+ист[её]к|(?:ист[её]к\w*|просрочен\w*|недействител\w*).{0,30}сертификат\w*)/i
      ],
      recommendation: 'Обновить сертификат/цепочку доверия CA и включить автоматическую ротацию (autoRotate=true) с мониторингом срока действия.'
    },
    {
      id: 'config_missing',
      category: 'Конфигурация',
      title: 'Отсутствующий или некорректный параметр конфигурации',
      originWeight: 54,
      precursorRegexes: [
        /(?:reloading|loading|updating)\s+config|перезагрузк\w+\s+конфиг/i
      ],
      causeRegexes: [
        /(?:missing|undefined|empty|invalid|malformed|corrupted)\s+(?:required\s+)?(?:env|environment\s+variable|config|configuration|property|setting|secret|key|parameter)/i,
        /(?:config|configuration|yaml|json|env|конфиг\w*|переменн\w+\s+окружен\w*).{0,45}(?:missing|not\s+found|invalid|parse\s+error|syntax\s+error|отсутств|не\s+задан|некорректн|ошибка\s+чтен)/i,
        /(?:отсутств\w*|не\s+задан\w*|не\s+найден\w*|некорректн\w*|ошибка\s+чтен\w*).{0,45}(?:параметр\w*\s+конфиг\w*|конфиг\w*|переменн\w+\s+окружен\w*|настройк\w*)/i,
        /keyerror:\s*['"][A-Z0-9_]+['"]|environment\s+variable(?:\s+['"]?[A-Z0-9_]+['"]?)?\s+not\s+set/i
      ],
      recommendation: 'Проверить переменные окружения, секреты и валидность конфигурационного файла перед деплоем.'
    },
    {
      id: 'port_in_use',
      category: 'Сеть / Порты',
      title: 'Конфликт сетевого порта (EADDRINUSE: порт уже занят)',
      originWeight: 54,
      precursorRegexes: [],
      causeRegexes: [
        /\beaddrinuse\b|bindexception|address\s+(?:already\s+)?in\s+use|failed\s+to\s+bind\s+to\s+address|bind\s+failed:\s*port|порт\s+\d*\s*уже\s+(?:занят|используется)/i
      ],
      recommendation: 'Освободить занятый порт (завершить зависший старый процесс) или скорректировать конфигурацию портов сервиса.'
    },
    {
      id: 'dns_network',
      category: 'Сеть / DNS / Соединения',
      title: 'Ошибка разрешения имени хоста (DNS) или обрыв сетевого соединения',
      originWeight: 54,
      precursorRegexes: [
        /(?:packet\s+loss|network\s+latency|retransmit|потер\w+\s+пакет)/i
      ],
      causeRegexes: [
        /unknownhostexception|name_resolution_failed|имя\s+узла\s+не\s+найдено|ip-адрес\s+получить\s+не\s+удалось/i,
        /(?:dns|enotfound|eai_again|nxdomain|name\s+or\s+service\s+not\s+known|getaddrinfo|could\s+not\s+resolve\s+host|ошибка\s+dns|не\s+удалось\s+разрешить\s+имя)/i,
        /(?:econnrefused|econnreset|ehostunreach|enetunreach|\bepipe\b|broken\s+pipe|connection\s+(?:refused|reset\s+by\s+peer|reset|closed\s+prematurely)|no\s+route\s+to\s+host|сеть\s+недоступна|соединение\s+(?:отклонено|сброшено|разорвано)|удалённый\s+хост\s+принудительно\s+разорвал)/i
      ],
      recommendation: 'Проверить имя хоста в конфигурации, DNS-записи, сетевую связность и доступность целевого порта.'
    },
    {
      id: 'upstream_timeout',
      category: 'Сеть / Таймаут внешнего сервиса',
      title: 'Таймаут ожидания ответа или недоступность внешнего сервиса',
      originWeight: 51,
      precursorRegexes: [],
      causeRegexes: [
        /sockettimeoutexception|connecttimeoutexception|\betimedout\b|bank_timeout|connection\s+timed\s+out|connect\s+timed\s+out/i,
        /превышено\s+время\s+ожидания\s+ответа\s+от|таймаут\s+(?:подключения|соединения|обращения)\s+к|(?:внешний\s+сервис|провайдер|шлюз|узел)\s+не\s+отвечает/i
      ],
      recommendation: 'Проверить корректность настроек timeoutMs относительно реального времени ответа внешнего сервиса и его доступность.'
    },
    {
      id: 'code_runtime_exception',
      category: 'Код / Ошибка времени выполнения',
      title: 'Необработанное программное исключение в логике компонента',
      originWeight: 53,
      precursorRegexes: [],
      causeRegexes: [
        /(?:nullpointerexception|nullreferenceexception|overflowexception|argumentnullexception|invalidoperationexception|keynotfoundexception|dividebyzeroexception|runtimeerror|notimplementederror|attributeerror|typeerror|keyerror|indexerror|valueerror|indexoutofboundsexception|arrayindexoutofboundsexception|illegalargumentexception|illegalstateexception|unsupportedoperationexception|numberformatexception|classcastexception|classnotfoundexception|nosuchmethoderror|assertionerror|arithmeticexception|zerodivisionerror|division\s+by\s+zero|nil\s+pointer\s+dereference|cannot\s+read\s+propert|segmentation\s+fault|\bsigsegv\b)/i,
        /(?:^|\s)Exception:\s+\S+/i,
        /(?:деление\s+на\s+ноль|обращение\s+к\s+null|разыменование\s+пустого\s+указателя|выход\s+за\s+границы\s+массива|некорректный\s+аргумент)/i
      ],
      recommendation: 'Исправить дефект в коде компонента (добавить проверку входных значений/null-check и покрыть сценарий модульным тестом).'
    },
    {
      id: 'data_serialization',
      category: 'Данные / Контракт API и событий',
      title: 'Ошибка десериализации / несоответствие схемы данных или контракта событий',
      originWeight: 55,
      precursorRegexes: [
        /partner_notice|обновлена\s+версия\s+api/i,
        /schema_selected|oldschemaversion|newschemaversion|обновлена\s+версия\s+схемы/i
      ],
      causeRegexes: [
        /unsupportedschemaversionexception|schemamismatchexception|invalidprotocolbufferexception|avro.*exception|message_decode_failed|incompatible\s+schema|schema\s+version\s+\S+\s+(?:is\s+)?not\s+supported/i,
        /версия\s+схемы\s+не\s+поддерживается|несовместим\w+\s+верси\w+\s+схемы|ошибка\s+декодирования\s+(?:сообщения|события)/i,
        /deserialization_failed|mismatchedinputexception|jsondecodeerror|jsonparseexception|unexpected\s+token|invalid\s+json|deserialization\s+error|schema\s+validation\s+failed|corruptrecordexception|checksum\s+mismatch|xmlparseexception/i,
        /ошибка\s+(?:разбора|парсинга|десериализации)\s+(?:json|xml|данных)|невозможно\s+преобразовать\s+строку|невалидн\w+\s+json|контрольн\w+\s+сумм\w*\s+не\s+совпад|нарушение\s+схемы\s+данных/i
      ],
      recommendation: 'Согласовать версию схемы событий/API между отправителем и потребителем (обеспечить обратную совместимость при релизах и контрактное тестирование).'
    },
    {
      id: 'auth_credentials',
      category: 'Аутентификация / Доступ',
      title: 'Ошибка аутентификации: истёкший токен, ключ или отказ доступа',
      originWeight: 52,
      precursorRegexes: [
        /(?:^|[^а-яёa-z0-9_])(?:token|api[-_ ]?key|secret|токен\w*|ключ\w*)(?:$|[^а-яёa-z0-9_]).{0,25}(?:rotat|refresh|expir|обновлен|истек)/i
      ],
      causeRegexes: [
        /signatureverificationexception|unknownkeyidexception|forbiddenexception|accessdeniedexception|unauthorizedexception|key_not_found|insufficient_scope|role_revoked|secret_mismatch/i,
        /неизвестн\w+\s+ключ\s+подписи|ошибка\s+проверки\s+подписи|недостаточно\s+прав|токен\s+отозван|неверный\s+секрет|ошибка\s+авторизац/i,
        /(?:^|[^а-яёa-z0-9_])(?:jwt|token|api[-_ ]?key|signing\s+key|secret|credentials|password|токен\w*|ключ\w*|парол\w*)(?:$|[^а-яёa-z0-9_]).{0,40}(?:expired|invalid|mismatch|revoked|missing|rejected|failed|ист[её]к|неверн|недействител|отклон|отсутств)/i,
        /(?:^|[^а-яёa-z0-9_])(?:ист[её]к\w*|неверн\w*|недействител\w*|отклон\w*)(?:$|[^а-яёa-z0-9_]).{0,28}(?:^|[^а-яёa-z0-9_])(?:токен\w*|ключ\w*|парол\w*|подпис\w*)/i,
        /(?:authentication\s+failed|invalid\s+signature|permission\s+denied|access\s+denied|\beacces\b|ошибка\s+аутентификац|отказано\s+в\s+доступе)/i
      ],
      recommendation: 'Проверить ротацию ключей/токенов, права сервисного аккаунта и синхронизацию секретов.'
    },
    {
      id: 'cache_failure',
      category: 'Кэш (Redis / Memcached)',
      title: 'Сбой, недоступность или лавинообразный сброс кэш-сервера (Redis / Cache Stampede)',
      originWeight: 52,
      precursorRegexes: [
        /(?:redis|memcached|cache[-_ ]?(?:server|cluster|node)|кэш\w*|кеш\w*).{0,35}(?:latency|memory|warning|перегруж|задержк)/i,
        /cache_flushed|cache_cleared|hot_key_expired|массов\w+\s+сброс\s+кеш|сброшен\s+кеш/i
      ],
      causeRegexes: [
        /cache_stampede|thundering_herd|лавинообразн\w+\s+промах\w*\s+кеш/i,
        /(?:redis|memcached|cache[-_ ]?(?:server|cluster|node)?|кэш\w*|кеш\w*).{0,50}(?:connection\s+refused|unreachable|down|timeout|oom|maxmemory|clusterdown|failed|недоступ|отказ|переполн|таймаут)/i,
        /econnrefused.*6379|misconf\s+redis/i
      ],
      recommendation: 'Проверить состояние Redis, лимит памяти maxmemory, добавить singleflight/mutex на пересчёт горячих ключей и политику fallback.'
    },
    {
      id: 'queue_broker',
      category: 'Очередь сообщений',
      title: 'Сбой брокера сообщений, перебалансировка консьюмеров или переполнение очереди',
      originWeight: 52,
      precursorRegexes: [
        /(?:consumer\s+lag|queue\s+depth|queue\s+size|очеред\w*).{0,35}(?:growing|high|threshold|раст[её]т|превыш)/i
      ],
      causeRegexes: [
        /rebalance_storm|consumer_evicted|offset_commit_failed|queue_overflow|broker_unavailable|перебалансировк\w+\s+консьюмер|брокер\s+сообщений\s+недоступен|очередь\s+переполнена/i,
        /(?:kafka|rabbitmq|amqp|broker|queue|брокер|очеред[ьи]).{0,50}(?:unavailable|disconnected|refused|full|overflow|timeout|not\s+available|leader\s+not\s+available|недоступ|переполн|разорв|отказ)/i,
        /commitfailedexception|max\.poll\.interval\.ms|failed\s+to\s+publish\s+to\s+(?:kafka|queue|broker|topic)/i
      ],
      recommendation: 'Проверить доступность брокера, время обработки батча (max.poll.interval.ms) и дисковое место на узлах очереди.'
    },
    {
      id: 'rate_limit',
      category: 'Лимиты / Квоты',
      title: 'Превышение лимита запросов (Rate Limit / 429)',
      originWeight: 44,
      precursorRegexes: [
        /(?:rate\s+limit|quota|квот\w*).{0,30}(?:approaching|8\d%|9\d%|near)/i
      ],
      causeRegexes: [
        /(?:rate\s+limit\s+exceeded|too\s+many\s+requests|quota\s+exceeded|throttl|http\s*429|status[=:\s]*429|resource_exhausted|превышен\s+лимит\s+(?:запросов|попыток))/i
      ],
      recommendation: 'Настроить экспоненциальный backoff, кэширование ответов или увеличить квоту запросов.'
    },
    {
      id: 'file_not_found',
      category: 'Файловая система / Ввод-вывод',
      title: 'Отсутствует необходимый файл/каталог или ошибка ввода-вывода (ENOENT / EIO)',
      originWeight: 49,
      precursorRegexes: [],
      causeRegexes: [
        /(?:\benoent\b|\beio\b|filenotfounderror|ioexception|input\/output\s+error|no\s+such\s+file\s+or\s+directory|file\s+not\s+found|файл\s+не\s+найден|директория\s+не\s+найдена|ошибка\s+(?:чтения|записи)\s+файла|ошибка\s+ввода-вывода)/i
      ],
      recommendation: 'Проверить наличие файла на сервере, путь монтирования тома, права доступа и исправность хранилища.'
    }
  ];

  const VAGUE_GENERIC_ERROR_RE =
    /^(?:внутренняя\s+ошибка(?:\s+сервера|\s+обработки(?:\s+запроса)?)?|произошла\s+(?:неизвестная\s+|внутренняя\s+)?ошибка|неизвестная\s+ошибка|ошибка\s+(?:сервера|обработки|выполнения(?:\s+операции|\s+запроса)?)|сбой\s+(?:сервиса|системы|обработки|операции)|не\s+удалось\s+(?:выполнить|обработать)(?:\s+обработку)?\s+(?:запрос[а]?|операцию)|сервис\s+(?:временно\s+)?недоступен|internal\s+(?:server\s+)?error|something\s+went\s+wrong|unknown\s+error|unexpected\s+error|request\s+failed|operation\s+failed|service\s+unavailable|bad\s+gateway|gateway\s+timeout|an?\s+error\s+occurred)[.!?\s0-9()]*$/i;

  const SYMPTOM_PATTERNS = [
    { re: /(?:(?:http|status|code|статус|код)\s*[=:\s]\s*(?:500|502|503|504|507)\b|->\s*(?:500|502|503|504|507)\b|\((?:500|502|503|504|507)\)|\b(?:500|502|503|504|507)\s+(?:internal\s+server\s+error|bad\s+gateway|service\s+unavailable|gateway\s+timeout|insufficient\s+storage))/i, label: 'HTTP 5xx ошибка' },
    { re: /(?:internal\s+server\s+error|bad\s+gateway|service\s+unavailable|gateway\s+timeout|внутренняя\s+ошибка\s+(?:сервера|обработки\s+запроса)|сервис\s+временно\s+недоступен)/i, label: 'HTTP 5xx / внутренняя ошибка' },
    { re: /(?:circuit\s+breaker|fallback\s+triggered|degraded\s+mode|размыкатель\s+цепи)/i, label: 'срабатывание circuit breaker' },
    { re: /(?:retr(?:y|ying|ies)\s+(?:exhausted|failed|\d+\/\d+)|max\s+retries|giving\s+up|исчерпаны\s+попытки|повторная\s+попытка)/i, label: 'повторные попытки (retry)' },
    { re: /(?:upstream\s+(?:timeout|error|failed|unavailable|connect\s+error)|no\s+healthy\s+upstream|rpc\s+error:\s*code\s*=\s*(?:Unavailable|DeadlineExceeded|Internal|Unknown|Unimplemented)|downstream\s+(?:error|failed)|failed\s+to\s+(?:call|retrieve|send\s+order\s+confirmation)|error\s+calling|dependency\s+failed|сервис\s+хранения\s+вернул\s+ошибку|ошибка\s+вызова|ошибка\s+обращения\s+к|зависим\w+\s+сервис)/i, label: 'ошибка зависимого сервиса' },
    { re: /(?:request\s+failed|transaction\s+(?:rolled\s+back|aborted)|order\s+(?:failed|cancelled)|checkout\s+failed|unable\s+to\s+process|returning\s+error|запрос\s+завершился\s+с\s+ошибкой|откат\s+транзакции|не\s+удалось\s+(?:выполнить\s+обработку\s+запроса|обработать|рассчитать\s+стоимость\s+доставки|сохранить\s+заявку|создать\s+документ|получить\s+список\s+отч[её]тов|загрузить\s+данные|зафиксировать\s+финансовую|собрать\s+карточку))/i, label: 'отказ обработки запроса' },
    { re: /(?:файл\s+не\s+сохран[её]н|ошибка\s+(?:создания\s+документа|генерации\s+сессии|проведения\s+платежа|отправки\s+sms|расч[её]та\s+доставки|сохранения\s+временного\s+файла)|плат[её]ж\s+отклон[её]н|сбой\s+обработки\s+данных|критическая\s+ошибка\s+вычисления|резервирование\s+приостановлено|аварийное\s+прерывание\s+задачи)/i, label: 'последствие сбоя на уровне сервиса' },
    { re: /(?:message_dead_lettered|dead[-_ ]letter|перемещено\s+в\s+очередь\s+необработанных|отправлено\s+в\s+dlq)/i, label: 'перемещение в очередь необработанных (DLQ)' },
    { re: /(?:event=(?:result_timeout|reply_timeout|callback_timeout)|результат\s+\S+\s+не\s+получен|не\s+удалось\s+дождаться\s+расч[её]та|ожидание\s+результата\s+превысило)/i, label: 'таймаут ожидания результата от воркера' },
    { re: /(?:read\s+timed\s+out|request\s+timeout|gateway\s+timeout|context\s+deadline\s+exceeded|deadline_exceeded|таймаут\s+ожидания\s+ответа)/i, label: 'таймаут ожидания ответа' }
  ];

  const BENIGN_EVENTS = {
    application_started: true,
    application_running: true,
    process_alive: true,
    cache_miss: true,
    template_loaded: true,
    cache_eviction: true,
    cache_evicted: true,
    deprecated_syntax: true,
    rule_deprecated: true,
    expired_sessions_removed: true,
    rate_deviation: true,
    address_normalized: true,
    flag_updated: true,
    zones_reloaded: true,
    cleanup_completed: true
  };

  const NOISE_PATTERNS = [
    /(?:healthcheck|health\s*check|liveness|readiness|heartbeat|ping\s+ok|keepalive|проверка\s+(?:здоровья|жизни|доступности|работоспособности|состояния)|страница\s+состояния\s+приложения\s+доступна)/i,
    /(?:deprecated|deprecation\s+warning|will\s+be\s+removed\s+in\s+future|устаревш\w+\s+(?:метод|тег)|помечено\s+как\s+архивное)/i,
    /(?:cache\s+miss|отсутствует\s+в\s+кеше|вытеснение\s+старых\s+ключей|очищены\s+устаревшие|удалены\s+ист[её]кшие\s+токены)/i,
    /(?:в\s+пределах\s+нормы|уточн[её]н\s+по\s+справочнику|включ[её]н\s+новый\s+блок\s+промо)/i,
    /(?:using\s+default|fallback\s+to\s+default|используется\s+значение\s+по\s+умолчанию|применено\s+значение\s+по\s+умолчанию)/i,
    /(?:routine\s+cleanup|metrics\s+exported|scheduled\s+gc\s+completed)/i
  ];

  function matchRootCauseRules(text) {
    const matches = [];
    for (let i = 0; i < ROOT_CAUSE_RULES.length; i++) {
      const rule = ROOT_CAUSE_RULES[i];
      let matchedCause = false;
      for (let j = 0; j < rule.causeRegexes.length; j++) {
        if (rule.causeRegexes[j].test(text)) {
          matches.push({ rule: rule, matchType: 'cause' });
          matchedCause = true;
          break;
        }
      }
      if (!matchedCause) {
        for (let k = 0; k < rule.precursorRegexes.length; k++) {
          if (rule.precursorRegexes[k].test(text)) {
            matches.push({ rule: rule, matchType: 'precursor' });
            break;
          }
        }
      }
    }
    return matches;
  }

  function matchSymptomPatterns(text, httpStatus, eventName) {
    const labels = [];
    if (httpStatus && httpStatus >= 500) {
      labels.push('HTTP ' + httpStatus);
    }
    if (eventName && /(?:_failed$|request_completed|service_locked|worker_crashed)/i.test(eventName)) {
      if (httpStatus && httpStatus >= 500 && labels.length === 0) {
        labels.push('HTTP ' + httpStatus);
      }
    }
    for (let i = 0; i < SYMPTOM_PATTERNS.length; i++) {
      if (SYMPTOM_PATTERNS[i].re.test(text)) {
        if (labels.indexOf(SYMPTOM_PATTERNS[i].label) === -1) {
          labels.push(SYMPTOM_PATTERNS[i].label);
        }
      }
    }
    return labels;
  }

  function isBenignNoise(text, level, eventName, httpStatus) {
    if (level === 'ERROR' || level === 'FATAL') return false;
    if (httpStatus && httpStatus >= 500) return false;
    if (eventName && BENIGN_EVENTS[String(eventName).toLowerCase()]) return true;
    // Клиентские ошибки валидации (400 / 404 / 422) на уровне INFO/WARN — штатное отклонение запроса, а не падение сервера
    if (httpStatus && (httpStatus === 400 || httpStatus === 404 || httpStatus === 422)) return true;
    for (let i = 0; i < NOISE_PATTERNS.length; i++) {
      if (NOISE_PATTERNS[i].test(text)) return true;
    }
    return false;
  }

  function isVagueGenericMessage(text) {
    if (!text) return true;
    const cleaned = String(text).trim();
    if (cleaned.length < 4) return true;
    return VAGUE_GENERIC_ERROR_RE.test(cleaned);
  }

  root.Patterns = {
    ROOT_CAUSE_RULES: ROOT_CAUSE_RULES,
    SYMPTOM_PATTERNS: SYMPTOM_PATTERNS,
    NOISE_PATTERNS: NOISE_PATTERNS,
    BENIGN_EVENTS: BENIGN_EVENTS,
    VAGUE_GENERIC_ERROR_RE: VAGUE_GENERIC_ERROR_RE,
    matchRootCauseRules: matchRootCauseRules,
    matchSymptomPatterns: matchSymptomPatterns,
    isBenignNoise: isBenignNoise,
    isVagueGenericMessage: isVagueGenericMessage
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = root.Patterns;
  }
})(typeof window !== 'undefined' ? window : globalThis);
