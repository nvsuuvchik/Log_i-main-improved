/**
 * LogRCA — Universal Log Parser (v3 — Hardened)
 * Зона ответственности в команде: Артём (Backend / Core Engine)
 *
 * Поддерживает:
 *  - Гибридный формат Сбера (<ISO_UTC_TIME> <LEVEL> service=... component=... traceId=... event=... message="...")
 *  - Стандартные текстовые логи, JSON Lines (NDJSON), чистый logfmt, syslog, Python/Java/Nginx, RU/EN
 *  - Очистку UTF-8 BOM и ANSI-кодов терминала без смещения номеров строк
 *  - Многострочные стектрейсы Java (`Caused by:` любой глубины) и Python (`Traceback ...` до финальной строки исключения)
 *  - Детерминированный парсинг времени в UTC (включая `T24:00:00Z` и микросекунды `.123456`)
 */
(function (global) {
  'use strict';

  const root = (global.LogRCA = global.LogRCA || {});

  const LEVEL_MAP = {
    FATAL: 'FATAL',
    CRITICAL: 'FATAL',
    CRIT: 'FATAL',
    PANIC: 'FATAL',
    EMERG: 'FATAL',
    EMERGENCY: 'FATAL',
    ALERT: 'FATAL',
    'КРИТИЧЕСКАЯ': 'FATAL',
    'ФАТАЛ': 'FATAL',
    ERROR: 'ERROR',
    ERR: 'ERROR',
    SEVERE: 'ERROR',
    FAIL: 'ERROR',
    'ОШИБКА': 'ERROR',
    WARN: 'WARN',
    WARNING: 'WARN',
    WRN: 'WARN',
    'ПРЕДУПРЕЖДЕНИЕ': 'WARN',
    'ВНИМАНИЕ': 'WARN',
    INFO: 'INFO',
    INF: 'INFO',
    NOTICE: 'INFO',
    'ИНФО': 'INFO',
    DEBUG: 'DEBUG',
    DBG: 'DEBUG',
    'ОТЛАДКА': 'DEBUG',
    TRACE: 'TRACE',
    TRC: 'TRACE'
  };

  const LEVEL_RANK = {
    TRACE: 0,
    DEBUG: 1,
    INFO: 2,
    WARN: 3,
    ERROR: 4,
    FATAL: 5,
    UNKNOWN: -1
  };

  const ANSI_ESCAPE_RE = /\x1b\[[0-9;]*[a-zA-Z]/g;

  const LEVEL_TOKEN_RE =
    /(?:^|[\s\[|])(FATAL|CRITICAL|CRIT|PANIC|EMERG|EMERGENCY|ERROR|ERR|SEVERE|WARNING|WARN|WRN|INFO|INF|NOTICE|DEBUG|DBG|TRACE|TRC|КРИТИЧЕСКАЯ|ОШИБКА|ПРЕДУПРЕЖДЕНИЕ|ИНФО|ОТЛАДКА)(?=$|[\s\]|:,-])/i;

  const TIMESTAMP_PATTERNS = [
    // ISO 8601 (включая нестандартный час 24:00:00Z и микросекунды)
    /(\d{4}[-/]\d{2}[-/]\d{2}[T\s]\d{2}:\d{2}:\d{2}(?:[.,]\d{1,9})?(?:Z|[+-]\d{2}:?\d{2})?)/,
    // DD.MM.YYYY HH:MM:SS
    /(\d{2}\.\d{2}\.\d{4}\s+\d{2}:\d{2}:\d{2}(?:[.,]\d{1,6})?)/,
    // Syslog: Nov 28 14:02:11
    /\b((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{1,2}\s+\d{2}:\d{2}:\d{2})\b/i,
    // Time-only: 14:02:11.123
    /(?:^|\[|\s)(\d{2}:\d{2}:\d{2}(?:[.,]\d{1,6})?)(?=\]|\s|$)/
  ];

  const CONTINUATION_RE =
    /^(?:\s{2,}|\t+|at\s+[\w.$<>\/]+\(|Traceback\s*\(most\s+recent\s+call\s+last\):|During\s+handling\s+of\s+the\s+above\s+exception|The\s+above\s+exception\s+was\s+the\s+direct\s+cause|File\s+"[^"]+",\s*line\s+\d+|Caused\s+by:|Suppressed:|\.\.\.\s+\d+\s+more|\s*\^+\s*$)/i;

  const PYTHON_FINAL_EXCEPTION_RE =
    /^(?:[A-Za-z_][A-Za-z0-9_.]*(?:Error|Exception|Warning|Interrupt|Exit|Fault)|panic):(?:\s+.*)?$/;

  const EMPTY_TRACE_VALUES = new Set([
    '-', 'none', 'null', 'n/a', 'na', 'undefined', '0000000000000000'
  ]);

  function stripAnsi(str) {
    return str.indexOf('\x1b') !== -1 ? str.replace(ANSI_ESCAPE_RE, '') : str;
  }

  function normalizeLevel(rawLevel) {
    if (rawLevel === null || rawLevel === undefined || rawLevel === '') return 'UNKNOWN';
    if (typeof rawLevel === 'number' || /^\d{2}$/.test(String(rawLevel).trim())) {
      const n = Number(rawLevel);
      if (n >= 60) return 'FATAL';
      if (n >= 50) return 'ERROR';
      if (n >= 40) return 'WARN';
      if (n >= 30) return 'INFO';
      if (n >= 20) return 'DEBUG';
      if (n >= 10) return 'TRACE';
    }
    const key = String(rawLevel).trim().toUpperCase();
    return LEVEL_MAP[key] || 'UNKNOWN';
  }

  function normalizeFractionAndTz(isoLike) {
    // Приводим дробную часть секунд к 3 знакам (.123456 -> .123) и гарантируем суффикс таймзоны (UTC по умолчанию)
    let s = isoLike.replace(',', '.');
    s = s.replace(/\.(\d{1,9})(?=(?:Z|[+-]\d{2}:?\d{2})?$)/, function (_, frac) {
      return '.' + frac.slice(0, 3).padEnd(3, '0');
    });
    if (!/(?:Z|[+-]\d{2}:?\d{2})$/i.test(s)) {
      s += 'Z';
    }
    return s;
  }

  function parseTimestampToMs(tsStr) {
    if (tsStr === null || tsStr === undefined || tsStr === '') return null;
    if (typeof tsStr === 'number' && Number.isFinite(tsStr)) {
      if (tsStr > 1e12) return tsStr;
      if (tsStr > 1e9) return tsStr * 1000;
      return null;
    }
    const s = String(tsStr).trim();
    if (/^\d{13}$/.test(s)) return Number(s);
    if (/^\d{10}$/.test(s)) return Number(s) * 1000;

    // Поддержка нестандартного ISO вида 2026-11-18T24:00:00.100Z -> следующий день 00:00:00.100Z
    const hour24 = s.match(/^(\d{4}[-/]\d{2}[-/]\d{2})[T\s]24:(\d{2}:\d{2}(?:[.,]\d{1,9})?)(Z|[+-]\d{2}:?\d{2})?$/);
    if (hour24) {
      const baseDate = hour24[1].replace(/\//g, '-');
      const iso0 = normalizeFractionAndTz(baseDate + 'T00:' + hour24[2] + (hour24[3] || 'Z'));
      const baseMs = Date.parse(iso0);
      return Number.isNaN(baseMs) ? null : baseMs + 24 * 3600 * 1000;
    }

    // DD.MM.YYYY HH:MM:SS
    const ruMatch = s.match(/^(\d{2})\.(\d{2})\.(\d{4})\s+(\d{2}):(\d{2}):(\d{2})(?:[.,](\d{1,6}))?$/);
    if (ruMatch) {
      const msPart = (ruMatch[7] || '000').slice(0, 3).padEnd(3, '0');
      const iso = `${ruMatch[3]}-${ruMatch[2]}-${ruMatch[1]}T${ruMatch[4]}:${ruMatch[5]}:${ruMatch[6]}.${msPart}Z`;
      const ms = Date.parse(iso);
      return Number.isNaN(ms) ? null : ms;
    }

    // Time-only HH:MM:SS(.ms)
    const timeOnly = s.match(/^(\d{2}):(\d{2}):(\d{2})(?:[.,](\d{1,6}))?$/);
    if (timeOnly) {
      const msPart = (timeOnly[4] || '000').slice(0, 3).padEnd(3, '0');
      const ms = Date.parse(`2026-01-01T${timeOnly[1]}:${timeOnly[2]}:${timeOnly[3]}.${msPart}Z`);
      return Number.isNaN(ms) ? null : ms;
    }

    // Syslog: Nov 28 14:02:11
    const syslog = s.match(/^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{1,2})\s+(\d{2}:\d{2}:\d{2})$/i);
    if (syslog) {
      const ms = Date.parse(`${syslog[1]} ${syslog[2]}, 2026 ${syslog[3]} UTC`);
      return Number.isNaN(ms) ? null : ms;
    }

    const isoCandidate = normalizeFractionAndTz(s.replace(/\//g, '-').replace(/\s+/, 'T'));
    const ms = Date.parse(isoCandidate);
    return Number.isNaN(ms) ? null : ms;
  }

  function isRealTraceId(val) {
    if (!val) return false;
    const norm = String(val).trim().toLowerCase();
    return Boolean(norm) && !EMPTY_TRACE_VALUES.has(norm);
  }

  function extractTraceIds(text, fields) {
    const ids = new Set();

    if (fields) {
      const fieldKeys = [
        'traceid', 'trace_id', 'requestid', 'request_id', 'req_id',
        'correlationid', 'correlation_id', 'txid', 'tx_id',
        'orderid', 'order_id', 'jobid', 'job_id',
        'messageid', 'message_id', 'eventid', 'event_id',
        'taskid', 'task_id', 'batchid', 'batch_id',
        'sagaid', 'saga_id', 'shipmentid', 'shipment_id',
        'operationid', 'operation_id', 'workflowid', 'workflow_id'
      ];
      for (let i = 0; i < fieldKeys.length; i++) {
        const val = fields[fieldKeys[i]];
        if (isRealTraceId(val)) {
          ids.add(String(val).trim().toLowerCase());
        }
      }
    }

    if (text) {
      const kvRe =
        /\b(?:trace[_-]?id|request[_-]?id|req[_-]?id|corr(?:elation)?[_-]?id|tx[_-]?id|transaction[_-]?id|order[_-]?id|job[_-]?id|message[_-]?id|event[_-]?id|task[_-]?id|batch[_-]?id|saga[_-]?id|shipment[_-]?id|operation[_-]?id|session[_-]?id|span[_-]?id|req|tx)\s*[=:]\s*["']?([A-Za-z0-9._-]+)["']?/gi;
      let m;
      while ((m = kvRe.exec(text)) !== null) {
        if (isRealTraceId(m[1])) ids.add(m[1].toLowerCase());
      }

      const bracketRe = /\[((?:req|trace|tx|corr|order|job|msg|task|saga)[-_:#][A-Za-z0-9._-]+)\]/gi;
      while ((m = bracketRe.exec(text)) !== null) {
        if (isRealTraceId(m[1])) ids.add(m[1].toLowerCase());
      }
    }

    return Array.from(ids);
  }

  function extractHttpStatus(text, fields) {
    if (fields) {
      const st = fields.status || fields.http_status || fields.httpstatus;
      if (st && /^\d{3}$/.test(String(st))) {
        return parseInt(String(st), 10);
      }
    }
    if (!text) return null;
    const patterns = [
      /\b(?:http|status|code|resp(?:onse)?|статус|код)\s*[=:\s]\s*([2-5]\d{2})\b/i,
      /\b->\s*([2-5]\d{2})\b/,
      /\(([45]\d{2})\)/,
      /\b([45]\d{2})\s+(?:Bad Request|Unauthorized|Forbidden|Not Found|Too Many Requests|Internal Server Error|Bad Gateway|Service Unavailable|Gateway Timeout|Insufficient Storage)\b/i
    ];
    for (let i = 0; i < patterns.length; i++) {
      const m = text.match(patterns[i]);
      if (m) return parseInt(m[1], 10);
    }
    return null;
  }

  function extractExceptionType(text, fields) {
    if (fields && fields.exception) return String(fields.exception).trim();
    if (!text) return null;
    const m = text.match(/\b([A-Z][A-Za-z0-9_]*(?:Error|Exception|Fault|Timeout|Panic))\b/);
    if (m) return m[1];
    const bare = text.match(/\bException(?=\s*:)/);
    return bare ? 'Exception' : null;
  }

  function cleanComponentName(name) {
    if (!name) return null;
    const cleaned = String(name).trim().replace(/^[\[\(<'"]+|[\]\)>'":;,-]+$/g, '').trim();
    if (!cleaned || cleaned.length > 52) return null;
    if (/^\d+$/.test(cleaned)) return null;
    if (/^\d{2}:\d{2}:\d{2}/.test(cleaned)) return null;
    if (/^\d{4}[-/]\d{2}[-/]\d{2}/.test(cleaned)) return null;
    if (LEVEL_MAP[cleaned.toUpperCase()]) return null;
    if (/^(?:req|trace|tx|corr|order|job)[-_:#]/i.test(cleaned)) return null;
    return cleaned;
  }

  function inferComponentFromMessage(message) {
    if (!message) return null;
    const rules = [
      { re: /(?:postgres|postgresql|mysql|mariadb|sqlite|oracle|mssql|db[-_ ]?pool|database|hikari|sqlalchemy|баз[аыеу]\s+данных|пул\w*\s+подключ)/i, name: 'database' },
      { re: /(?:redis|memcached|cache[-_ ]?service|кэш|кеш)/i, name: 'cache' },
      { re: /(?:kafka|rabbitmq|amqp|celery|broker|очеред[ьи]|брокер)/i, name: 'message-queue' },
      { re: /(?:auth[-_ ]?service|oauth|jwt|keycloak|sso|авторизац|аутентификац)/i, name: 'auth-service' },
      { re: /(?:payment[-_ ]?service|billing|checkout|плат[её]ж|оплат)/i, name: 'payment-service' },
      { re: /(?:order[-_ ]?service|заявк|заказ)/i, name: 'order-service' },
      { re: /(?:api[-_ ]?gateway|nginx|envoy|ingress|proxy|шлюз)/i, name: 'api-gateway' },
      { re: /(?:config[-_ ]?loader|config[-_ ]?service|dotenv|конфиг|настройк)/i, name: 'config' },
      { re: /(?:storage|s3|disk|filesystem|диск|хранилищ)/i, name: 'storage' },
      { re: /(?:dns|tls|ssl|cert|сертификат)/i, name: 'network-tls' }
    ];
    for (let i = 0; i < rules.length; i++) {
      if (rules[i].re.test(message)) return rules[i].name;
    }
    return null;
  }

  function extractLeadingTimestampAndLevel(prefix) {
    let rest = String(prefix || '').trim();
    let timestampStr = null;
    let timestampMs = null;

    for (let i = 0; i < TIMESTAMP_PATTERNS.length; i++) {
      const m = rest.match(TIMESTAMP_PATTERNS[i]);
      if (m && m.index <= 2) {
        timestampStr = m[1];
        timestampMs = parseTimestampToMs(timestampStr);
        rest = (rest.slice(0, m.index) + ' ' + rest.slice(m.index + m[0].length)).trim();
        rest = rest.replace(/^[\[\]|:\-\s]+/, '').trim();
        break;
      }
    }

    let level = 'UNKNOWN';
    const levelMatch = rest.match(LEVEL_TOKEN_RE);
    if (levelMatch && levelMatch.index <= 48) {
      level = normalizeLevel(levelMatch[1]);
    }

    return {
      timestampStr: timestampStr,
      timestampMs: timestampMs,
      level: level,
      levelMatch: levelMatch,
      rest: rest
    };
  }

  function tryParseJsonLine(cleanRaw, originalRaw, lineNumber) {
    const trimmed = cleanRaw.trim();
    if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return null;
    try {
      const obj = JSON.parse(trimmed);
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;

      const fields = Object.create(null);
      Object.keys(obj).forEach(function (k) {
        const v = obj[k];
        if (v !== null && v !== undefined) {
          if (typeof v !== 'object') {
            fields[k.toLowerCase()] = String(v);
          } else if (!Array.isArray(v)) {
            // Раскрываем 1 уровень вложенности (ECS / OpenTelemetry: service.name, error.type, http.status)
            Object.keys(v).forEach(function (subK) {
              const sv = v[subK];
              if (sv !== null && sv !== undefined && typeof sv !== 'object') {
                const flatKey = (k + '.' + subK).toLowerCase();
                fields[flatKey] = String(sv);
                if (fields[subK.toLowerCase()] === undefined) {
                  fields[subK.toLowerCase()] = String(sv);
                }
              }
            });
          }
        }
      });

      const tsVal = obj.timestamp || obj.ts || obj.time || obj['@timestamp'] || obj.date || null;
      const lvlVal = obj.level !== undefined ? obj.level : (obj.severity || obj.lvl || obj.log_level || fields['log.level'] || null);
      const serviceVal = (typeof obj.service === 'string' ? obj.service : (obj.service && obj.service.name)) || obj.app || fields['service.name'] || null;
      const compVal = obj.component || obj.logger || obj.module || obj.source || serviceVal || null;
      const errObjMsg = obj.error && typeof obj.error === 'object' ? (obj.error.message || obj.error.type) : null;
      const msgVal = obj.message || obj.msg || (typeof obj.error === 'string' ? obj.error : errObjMsg) || obj.text || obj.event || trimmed;
      if (obj.error && typeof obj.error === 'object' && obj.error.type && !fields.exception) {
        fields.exception = String(obj.error.type);
      }
      if (obj.http && typeof obj.http === 'object' && (obj.http.status || obj.http.status_code) && !fields.status) {
        fields.status = String(obj.http.status || obj.http.status_code);
      }
      if (obj.trace && typeof obj.trace === 'object' && obj.trace.id && !fields.traceid) {
        fields.traceid = String(obj.trace.id);
      }

      const component = cleanComponentName(compVal);
      const service = cleanComponentName(serviceVal);
      const message = String(msgVal);
      if (!component && filePrefixComp) {
      component = filePrefixComp;
      hasExplicitComp = true;
    }

    const inferred = !component ? inferComponentFromMessage(message) : null;
      const level = normalizeLevel(lvlVal);
      const tsMs = parseTimestampToMs(tsVal);
      const tsDisplay = tsVal !== null && tsVal !== undefined
        ? (typeof tsVal === 'number' && tsMs ? new Date(tsMs).toISOString() : String(tsVal))
        : null;

      const hasLogMessageField = Boolean(
        obj.message || obj.msg || obj.event || obj.text ||
        typeof obj.error === 'string' || (obj.error && typeof obj.error === 'object')
      );
      const hasLogTime = tsMs !== null || (typeof tsVal === 'string' && tsVal.trim().length > 0);
      const isStructuredJson = Boolean(hasLogTime || level !== 'UNKNOWN' || (hasLogMessageField && Boolean(compVal)));

      return {
        lineNumber: lineNumber,
        raw: originalRaw,
        timestampStr: tsDisplay,
        timestampMs: tsMs,
        level: level,
        levelRank: LEVEL_RANK[level],
        service: service || null,
        rawComponent: component || inferred || 'unknown',
        component: component || inferred || 'unknown',
        componentInferred: !component,
        event: obj.event ? String(obj.event) : null,
        message: message,
        fields: fields,
        traceIds: extractTraceIds(trimmed, fields),
        httpStatus: extractHttpStatus(message, fields),
        exceptionType: extractExceptionType(message, fields),
        errorCode: fields.code || fields.errno || fields.sqlstate || null,
        isStructured: isStructuredJson,
        format: 'json',
        stackLines: [],
        causedByLines: [],
        mentionedComponents: []
      };
    } catch (e) {
      return null;
    }
  }

  function tryParseLogfmtLine(cleanRaw, originalRaw, lineNumber) {
    const pairs = Object.create(null);
    const kvRe = /(?:^|\s)([A-Za-z_][A-Za-z0-9_.-]*)=("([^"\\]*(?:\\.[^"\\]*)*)"|'([^'\\]*(?:\\.[^'\\]*)*)'|([^\s]+))/g;
    let m;
    let count = 0;
    let firstKvIndex = -1;

    while ((m = kvRe.exec(cleanRaw)) !== null) {
      if (firstKvIndex === -1) firstKvIndex = m.index;
      const key = m[1].toLowerCase();
      let val = m[3] !== undefined ? m[3] : (m[4] !== undefined ? m[4] : m[5]);
      if (m[3] !== undefined) {
        val = val.replace(/\\"/g, '"').replace(/\\\\/g, '\\');
      }
      pairs[key] = val;
      count++;
    }

    if (count < 2) return null;
    const hasLogKeys = Boolean(
      pairs.level || pairs.lvl || pairs.severity ||
      pairs.msg || pairs.message ||
      pairs.service || pairs.component || pairs.event
    );
    if (!hasLogKeys) return null;

    const prefix = firstKvIndex > 0 ? cleanRaw.slice(0, firstKvIndex) : '';
    const lead = extractLeadingTimestampAndLevel(prefix);

    const tsVal = pairs.ts || pairs.time || pairs.timestamp || lead.timestampStr || null;
    const lvlRaw = pairs.level || pairs.lvl || pairs.severity || (lead.level !== 'UNKNOWN' ? lead.level : null);
    const level = normalizeLevel(lvlRaw);

    const serviceVal = cleanComponentName(pairs.service || pairs.app || null);
    const compVal = cleanComponentName(pairs.component || pairs.module || pairs.logger || pairs.service || pairs.app || null);
    const msgVal = pairs.message || pairs.msg || pairs.error || cleanRaw.trim();
    const inferred = !compVal ? inferComponentFromMessage(msgVal) : null;

    return {
      lineNumber: lineNumber,
      raw: originalRaw,
      timestampStr: tsVal,
      timestampMs: parseTimestampToMs(tsVal),
      level: level,
      levelRank: LEVEL_RANK[level],
      service: serviceVal || null,
      rawComponent: compVal || inferred || 'unknown',
      component: compVal || inferred || 'unknown',
      componentInferred: !compVal,
      event: pairs.event || null,
      message: msgVal,
      fields: pairs,
      traceIds: extractTraceIds(cleanRaw, pairs),
      httpStatus: extractHttpStatus(cleanRaw, pairs),
      exceptionType: extractExceptionType(cleanRaw, pairs),
      errorCode: pairs.code || pairs.errno || pairs.sqlstate || null,
      isStructured: true,
      format: 'logfmt',
      stackLines: [],
      causedByLines: [],
      mentionedComponents: []
    };
  }

  function parseTextLine(cleanRaw, originalRaw, lineNumber) {
    // Поддержка формата Docker Compose / Kubernetes stern: `service-name-1 | 2026-12-01T10:00:01Z ERROR ...`
    let workingRaw = cleanRaw;
    let dockerPrefixComp = null;
    const dockerPrefixMatch = cleanRaw.match(/^([A-Za-z0-9][A-Za-z0-9_.-]{1,40})\s*\|\s+(.+)$/);
    if (dockerPrefixMatch && !LEVEL_MAP[dockerPrefixMatch[1].toUpperCase()] && !/^\d{2,4}[-/:.]/.test(dockerPrefixMatch[1])) {
      dockerPrefixComp = cleanComponentName(dockerPrefixMatch[1]);
      workingRaw = dockerPrefixMatch[2];
    }

    // Поддержка префикса имени файла лога (например, OpenStack: `nova-api.log.1.2017-05-16_13:53:08 2017-05-16 ...`)
    let filePrefixComp = null;
    if (!dockerPrefixComp) {
      const filePrefixMatch = workingRaw.match(/^([A-Za-z0-9_.-]+\.log(?:\.\d+)?(?:[._-]\d{4}[-_]\d{2}[-_]\d{2}[_T-]\d{2}[:_-]\d{2}[:_-]\d{2})?)\s+(\d{4}[-/]\d{2}[-/]\d{2}.*)$/);
      if (filePrefixMatch) {
        filePrefixComp = cleanComponentName(filePrefixMatch[1].split('.log')[0]);
        workingRaw = filePrefixMatch[2];
      }
    }

    const lead = extractLeadingTimestampAndLevel(workingRaw);
    const rest = lead.rest;
    let level = lead.level;
    const levelMatch = lead.levelMatch;

    let component = dockerPrefixComp;
    let hasExplicitComp = Boolean(dockerPrefixComp);
    let message = rest;

    // Pattern A: pipe-delimited `LEVEL | component | message`
    if (rest.indexOf('|') !== -1) {
      const parts = rest.split('|').map(function (p) { return p.trim(); }).filter(Boolean);
      if (parts.length >= 2) {
        for (let p = 0; p < Math.min(3, parts.length); p++) {
          if (LEVEL_MAP[parts[p].toUpperCase()]) {
            level = normalizeLevel(parts[p]);
          } else if (!component) {
            const candidate = cleanComponentName(parts[p]);
            if (candidate && parts.length >= 3) {
              component = candidate;
              hasExplicitComp = true;
            }
          }
        }
        if (component) {
          message = parts.slice(parts.indexOf(component) + 1).join(' | ').trim() || parts[parts.length - 1];
        }
      }
    }

    // Pattern B: Bracketed component `[component]` (или Java FQN класс после `[thread] pkg.ClassName:`)
    if (!component) {
      const bracketRe = /\[([^\]]{2,48})\]/g;
      let bm;
      while ((bm = bracketRe.exec(rest)) !== null) {
        if (bm.index > 64) break;
        const inner = bm[1].trim();
        if (LEVEL_MAP[inner.toUpperCase()]) continue;
        const after = rest.slice(bm.index + bm[0].length).replace(/^[\s:\-|]+/, '').trim();
        const javaLoggerMatch = after.match(/^([a-z][\w$]*(?:\.[a-z][\w$]*){2,}\.([A-Z][A-Za-z0-9_$]*))\s*:\s*(.+)$/);
        if (javaLoggerMatch) {
          component = cleanComponentName(javaLoggerMatch[2]);
          hasExplicitComp = Boolean(component);
          if (component) {
            message = javaLoggerMatch[3].trim();
            break;
          }
        }
        const candidate = cleanComponentName(inner);
        if (candidate) {
          component = candidate;
          hasExplicitComp = true;
          if (after.length > 0) message = after;
          break;
        }
      }
    }

    // Pattern C: key=value component hint inside plain text
    if (!component) {
      const kvComp = rest.match(/\b(?:component|service|module|logger|source)\s*[=:]\s*([A-Za-zА-Яа-яЁё0-9_.-]{2,40})/i);
      if (kvComp) {
        component = cleanComponentName(kvComp[1]);
        if (component) hasExplicitComp = true;
      }
    }

    // Pattern D: `LEVEL component: message` or `LEVEL component - message`
    // Не трактуем обычный текст/глоссарий вида `word - пояснение` как лог, если нет ни времени, ни уровня.
    if (!component && (lead.timestampStr || level !== 'UNKNOWN')) {
      let afterLevel = rest;
      if (levelMatch && levelMatch.index <= 25) {
        afterLevel = rest.slice(levelMatch.index + levelMatch[0].length).replace(/^[\]\s:\-|]+/, '');
      }
      const compLead = afterLevel.match(/^([A-Za-zА-Яа-яЁё0-9_.-]{2,36})(?:\[\d+\])?\s*(?::|\s-\s)\s*(.+)$/);
      if (compLead) {
        const cand = cleanComponentName(compLead[1]);
        if (cand && !/^(?:error|failed|unable|cannot|exception|timeout|warning|request|response|ошибка|сбой|не|при)$/i.test(cand)) {
          component = cand;
          hasExplicitComp = true;
          message = compLead[2].trim();
        }
      }
    }

    // Pattern E: `component - LEVEL - message` (Python logging format)
    if (!component && levelMatch && levelMatch.index > 2) {
      const beforeLevel = rest.slice(0, levelMatch.index).replace(/[\s:\-|[\]]+$/, '').trim();
      const cand = cleanComponentName(beforeLevel);
      if (cand && cand.split(/\s+/).length <= 2) {
        component = cand;
        hasExplicitComp = true;
        const after = rest.slice(levelMatch.index + levelMatch[0].length).replace(/^[\]\s:\-|]+/, '').trim();
        if (after) message = after;
      }
    }

    if (message === rest && levelMatch && levelMatch.index <= 4) {
      const stripped = rest.slice(levelMatch.index + levelMatch[0].length).replace(/^[\]\s:\-|]+/, '').trim();
      if (stripped) message = stripped;
    }

    if (!component && filePrefixComp) {
      component = filePrefixComp;
      hasExplicitComp = true;
    }

    const inferred = !component ? inferComponentFromMessage(message) : null;
    const isStructured = Boolean(lead.timestampStr || level !== 'UNKNOWN' || hasExplicitComp);

    return {
      lineNumber: lineNumber,
      raw: originalRaw,
      timestampStr: lead.timestampStr,
      timestampMs: lead.timestampMs,
      level: level,
      levelRank: LEVEL_RANK[level],
      service: null,
      rawComponent: component || inferred || 'unknown',
      component: component || inferred || 'unknown',
      componentInferred: !component,
      event: null,
      message: message || cleanRaw.trim(),
      fields: {},
      traceIds: extractTraceIds(cleanRaw, null),
      httpStatus: extractHttpStatus(cleanRaw, null),
      exceptionType: extractExceptionType(cleanRaw, null),
      errorCode: null,
      isStructured: isStructured,
      format: 'text',
      stackLines: [],
      causedByLines: [],
      mentionedComponents: []
    };
  }

  function disambiguateMultiServiceComponents(entries) {
    const services = new Set();
    for (let i = 0; i < entries.length; i++) {
      if (entries[i].service) services.add(entries[i].service);
    }
    if (services.size <= 1) return;

    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (e.service && e.rawComponent && e.rawComponent !== 'unknown' && e.rawComponent.toLowerCase() !== e.service.toLowerCase()) {
        e.component = e.service + '/' + e.rawComponent;
      }
    }
  }

  function detectMentionedComponents(entries) {
    const compSet = new Set();
    const serviceToComps = Object.create(null);

    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (e.component && e.component !== 'unknown' && e.component.length >= 2) {
        compSet.add(e.component);
      }
      if (e.service) {
        serviceToComps[e.service.toLowerCase()] = serviceToComps[e.service.toLowerCase()] || new Set();
        serviceToComps[e.service.toLowerCase()].add(e.component);
      }
    }

    const components = Array.from(compSet);
    const tokenMatchers = new Map();
    const compoundMatchers = [];
    components.forEach(function (comp, index) {
      const base = comp.indexOf('/') !== -1 ? comp.split('/')[1] : comp;
      const shortName = base.replace(/[-_](?:service|svc|worker|api|node|pool|manager|handler|gateway)$/i, '');
      const aliases = new Set([comp.toLowerCase()]);
      if (base.length >= 3) aliases.add(base.toLowerCase());
      if (shortName.length >= 3) aliases.add(shortName.toLowerCase());
      for (const alias of aliases) {
        if (/^[A-Za-zА-Яа-яЁё0-9_-]+$/.test(alias)) {
          if (!tokenMatchers.has(alias)) tokenMatchers.set(alias, []);
          tokenMatchers.get(alias).push(index);
        } else {
          const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const pattern = new RegExp('(?:^|[^A-Za-zА-Яа-яЁё0-9_-])' + escaped + '(?:$|[^A-Za-zА-Яа-яЁё0-9_-])', 'i');
          compoundMatchers.push({ index: index, pattern: pattern });
        }
      }
    });

    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      // Упоминания компонентов в графе нужны только для аномальных/предупреждающих/ошибочных строк
      if ((entry.level === 'INFO' || entry.level === 'DEBUG' || entry.level === 'TRACE') && (!entry.httpStatus || entry.httpStatus < 400)) {
        entry.mentionedComponents = [];
        continue;
      }
      const fullText =
        entry.message + ' ' +
        (entry.fields && entry.fields.dependency ? entry.fields.dependency + ' ' : '') +
        (entry.fields && entry.fields.target ? entry.fields.target + ' ' : '') +
        entry.stackLines.map(function (s) { return s.raw; }).join(' ');

      const mentioned = new Set();

      const dep = entry.fields && (entry.fields.dependency || entry.fields.target);
      if (dep) {
        const depComps = serviceToComps[String(dep).toLowerCase()];
        if (depComps) {
          depComps.forEach(function (c) {
            if (c.toLowerCase() !== entry.component.toLowerCase()) mentioned.add(c);
          });
        }
      }

      const matchedIndices = new Set();
      const tokens = fullText.toLowerCase().match(/[A-Za-zА-Яа-яЁё0-9_-]+/g) || [];
      for (const token of tokens) {
        const indices = tokenMatchers.get(token);
        if (indices) indices.forEach(function (index) { matchedIndices.add(index); });
      }
      for (const matcher of compoundMatchers) {
        if (matcher.pattern.test(fullText)) matchedIndices.add(matcher.index);
      }
      // Сохраняем порядок компонентов из входного лога.
      const currentComponent = entry.component.toLowerCase();
      Array.from(matchedIndices).sort(function (a, b) { return a - b; }).forEach(function (index) {
        const component = components[index];
        if (component.toLowerCase() !== currentComponent) mentioned.add(component);
      });

      entry.mentionedComponents = Array.from(mentioned);
    }
  }

  function parseLog(rawText) {
    // Убираем UTF-8 BOM без сдвига номеров строк
    const safeText = (typeof rawText === 'string' ? rawText : '').replace(/^\uFEFF/, '');
    const lines = safeText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');

    const entries = [];
    let nonEmptyLines = 0;
    let structuredCount = 0;
    let inPythonTraceback = false;

    for (let i = 0; i < lines.length; i++) {
      const originalRaw = lines[i];
      const lineNumber = i + 1;
      if (!originalRaw || !originalRaw.trim()) {
        inPythonTraceback = false;
        continue;
      }
      nonEmptyLines++;

      const cleanRaw = stripAnsi(originalRaw);
      const trimmedClean = cleanRaw.trim();

      if (entries.length > 0) {
        const isCont = CONTINUATION_RE.test(cleanRaw);
        const isPyExcEnd = inPythonTraceback && PYTHON_FINAL_EXCEPTION_RE.test(trimmedClean);

        if (isCont || isPyExcEnd) {
          const prev = entries[entries.length - 1];
          prev.stackLines.push({ lineNumber: lineNumber, raw: cleanRaw });

          if (/^Traceback\s*\(most\s+recent\s+call\s+last\):/i.test(trimmedClean)) {
            inPythonTraceback = true;
          }

          if (/^\s*caused\s+by:/i.test(cleanRaw) || isPyExcEnd) {
            const cbObj = { lineNumber: lineNumber, raw: trimmedClean };
            prev.causedByLine = cbObj;
            prev.causedByLines.push(cbObj);
            const ex = extractExceptionType(trimmedClean, null);
            if (ex) prev.exceptionType = ex;
            if (isPyExcEnd) inPythonTraceback = false;
          } else if (!prev.exceptionType) {
            prev.exceptionType = extractExceptionType(cleanRaw, null);
          }
          continue;
        }
      }

      const parsed =
        tryParseJsonLine(cleanRaw, originalRaw, lineNumber) ||
        tryParseLogfmtLine(cleanRaw, originalRaw, lineNumber) ||
        parseTextLine(cleanRaw, originalRaw, lineNumber);

      inPythonTraceback = /(?:^|\s)Traceback\s*\(most\s+recent\s+call\s+last\):/i.test(parsed.message || trimmedClean);

      if (parsed.isStructured) structuredCount++;
      entries.push(parsed);
    }

    disambiguateMultiServiceComponents(entries);
    detectMentionedComponents(entries);

    const componentCounts = Object.create(null);
    const serviceSet = new Set();
    const levelCounts = { FATAL: 0, ERROR: 0, WARN: 0, INFO: 0, DEBUG: 0, TRACE: 0, UNKNOWN: 0 };

    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      levelCounts[e.level] = (levelCounts[e.level] || 0) + 1;
      if (e.component && e.component !== 'unknown') {
        componentCounts[e.component] = (componentCounts[e.component] || 0) + 1;
      }
      if (e.service) serviceSet.add(e.service);
    }

    return {
      lines: lines,
      entries: entries,
      stats: {
        totalLines: lines.length,
        nonEmptyLines: nonEmptyLines,
        entryCount: entries.length,
        structuredCount: structuredCount,
        structuredRatio: entries.length > 0 ? structuredCount / entries.length : 0,
        levelCounts: levelCounts,
        componentCounts: componentCounts,
        components: Object.keys(componentCounts),
        services: Array.from(serviceSet)
      }
    };
  }

  root.Parser = {
    parseLog: parseLog,
    normalizeLevel: normalizeLevel,
    parseTimestampToMs: parseTimestampToMs,
    LEVEL_RANK: LEVEL_RANK
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = root.Parser;
  }
})(typeof window !== 'undefined' ? window : globalThis);
