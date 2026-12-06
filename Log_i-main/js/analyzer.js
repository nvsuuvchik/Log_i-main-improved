/**
 * LogRCA — Multi-Signal & Structural Causal Root-Cause Analysis Engine (v3 — Hardened)
 * Зона ответственности в команде: Артём (Backend / Core Engine)
 *
 * Ключевые улучшения для v3:
 *  - Полная поддержка глубоких стектрейсов (множественные `Caused by:` и Python `Traceback`).
 *  - Ограниченное окно связей в графе и индекс идентификаторов запросов.
 *  - Сегментация кластеров инцидентов: одиночная самовосстановившаяся ошибка в начале файла не перебивает
 *    реальный каскадный сбой позже.
 *  - Точное различение утечки соединений пула БД (`request_completed` без `connection_released`) и
 *    исчерпания пула долгими активными запросами.
 *  - Структурные детекторы не блокируются ранними несвязанными ошибками.
 *  - Строгая монотонность номеров строк в причинно-следственной цепочке.
 */
(function (global) {
  'use strict';

  const root = (global.LogRCA = global.LogRCA || {});

  function getDeps() {
    const Parser = root.Parser || (typeof require === 'function' ? require('./parser.js') : null);
    const Patterns = root.Patterns || (typeof require === 'function' ? require('./patterns.js') : null);
    return { Parser: Parser, Patterns: Patterns };
  }

  function hasSharedTrace(a, b) {
    if (!a.traceIds || !b.traceIds || a.traceIds.length === 0 || b.traceIds.length === 0) return null;
    for (let i = 0; i < a.traceIds.length; i++) {
      if (b.traceIds.indexOf(a.traceIds[i]) !== -1) return a.traceIds[i];
    }
    return null;
  }

  function timeDeltaSec(a, b) {
    if (a.timestampMs !== null && b.timestampMs !== null) {
      return (b.timestampMs - a.timestampMs) / 1000;
    }
    return null;
  }

  function truncate(str, maxLen) {
    if (!str) return '';
    return str.length <= maxLen ? str : str.slice(0, maxLen - 1) + '…';
  }

  function isGatewayLayer(entry) {
    const comp = String(entry.rawComponent || entry.component || '').toLowerCase();
    return /^(?:http|api-gateway|gateway|nginx|ingress|proxy|controller|authcontroller)$/.test(comp) ||
      /gateway|httpserver|controller$/.test(comp);
  }

  function buildMatchText(entry) {
    const parts = [entry.message || ''];
    if (entry.event) parts.push('event=' + entry.event);
    if (entry.exceptionType) parts.push('exception=' + entry.exceptionType);
    if (entry.errorCode) parts.push('code=' + entry.errorCode);
    if (entry.fields) {
      const importantKeys = [
        'sqlstate', 'errno', 'code', 'autorotate', 'backoffms',
        'freeinodes', 'maxentries', 'ttlsec', 'newavailable', 'balance',
        'columntype', 'currentseq', 'oldhost', 'newhost', 'oldtimeoutms', 'newtimeoutms',
        'oldversion', 'newversion', 'oldschemaversion', 'newschemaversion',
        'schemaversion', 'supportedversion', 'affectsrequests', 'blocking',
        'oldport', 'newport', 'oldurl', 'newurl', 'oldkeyid', 'newkeyid',
        'url', 'dsn', 'secretversion', 'tokensecretversion', 'localsecretversion',
        'oldtable', 'newtable', 'oldscopes', 'newscopes', 'oldmode', 'newmode',
        'oldkid', 'newkid', 'requestedkid', 'cachedkid', 'blockingtx', 'runmigrations',
        'reason', 'setting', 'oldvalue', 'newvalue'
      ];
      for (let i = 0; i < importantKeys.length; i++) {
        const k = importantKeys[i];
        if (entry.fields[k] !== undefined && entry.fields[k] !== '') {
          parts.push(k + '=' + entry.fields[k]);
        }
      }
    }
    // Приоритет самой глубокой (последней) строке Caused by:, затем остальным Caused by и кадрам стектрейса
    if (entry.causedByLines && entry.causedByLines.length > 0) {
      for (let c = entry.causedByLines.length - 1; c >= 0; c--) {
        parts.push(entry.causedByLines[c].raw);
      }
    } else if (entry.causedByLine) {
      parts.push(entry.causedByLine.raw);
    }
    if (entry.stackLines && entry.stackLines.length) {
      const head = entry.stackLines.slice(0, 4).map(function (s) { return s.raw; });
      const tail = entry.stackLines.length > 4
        ? entry.stackLines.slice(-3).map(function (s) { return s.raw; })
        : [];
      parts.push(head.concat(tail).join(' '));
    }
    return parts.join(' ');
  }

  const FAST_ROUTINE_INFO_EVENTS = {
    request_started: true,
    request_completed: true,
    query_completed: true,
    metrics_flushed: true,
    metrics_push_completed: true,
    cache_state: true,
    scheduled_check_completed: true,
    application_running: true,
    application_started: true,
    file_saved: true,
    document_rendered: true,
    job_completed: true,
    thumbnail_saved: true,
    frame_extracted: true,
    connection_acquired: true,
    connection_released: true,
    message_published: true,
    message_delivered: true,
    waiting_for_result: true
  };

  function annotateEntries(entries, Patterns) {
    return entries.map(function (entry, idx) {
      const stackText = entry.stackLines && entry.stackLines.length > 0
        ? entry.stackLines.map(function (s) { return s.raw; }).join(' ')
        : '';
      const hasStackException = Boolean(
        entry.exceptionType &&
        ((entry.stackLines && entry.stackLines.length > 0) ||
          (entry.causedByLines && entry.causedByLines.length > 0) ||
          /error\s+status\s+code|unhandled|exception\s+in\s+thread|traceback|severe:/i.test((entry.message || '') + ' ' + stackText))
      );
      const isLowLevel = !hasStackException && (entry.level === 'INFO' || entry.level === 'DEBUG' || entry.level === 'TRACE');
      const isHardError = entry.level === 'ERROR' || entry.level === 'FATAL' || (entry.httpStatus && entry.httpStatus >= 500) || hasStackException;

      // Быстрый путь O(1) для штатных INFO-строк (ускоряет длинные логи 1 000–20 000 строк в 5–8 раз)
      if (isLowLevel && !isHardError && (!entry.httpStatus || entry.httpStatus < 400) &&
          entry.event && FAST_ROUTINE_INFO_EVENTS[entry.event] &&
          (!entry.fields || (entry.fields.newavailable === undefined && entry.fields.freeinodes === undefined && !(Number(entry.fields.durationms) >= 1500)))) {
        return Object.assign({}, entry, {
          index: idx,
          fullText: entry.message || '',
          causeMatches: [],
          precursorMatches: [],
          bestCauseRule: null,
          bestPrecursorRule: null,
          symptomLabels: [],
          isPureSymptom: false,
          benignNoise: true,
          isHardError: false,
          isErrorLike: false,
          isWarningLike: false,
          isPrecursor: false,
          isAnomaly: false,
          explicitNonImpact: false,
          selfRecovered: false,
          recoveryLine: null,
          isDecoy: false
        });
      }

      const fullText = buildMatchText(entry);
      const benignNoise = Patterns.isBenignNoise(fullText, entry.level, entry.event, entry.httpStatus);
      const ruleMatches = benignNoise ? [] : Patterns.matchRootCauseRules(fullText);
      const causeMatches = ruleMatches.filter(function (m) { return m.matchType === 'cause'; });
      const precursorMatches = ruleMatches.filter(function (m) { return m.matchType === 'precursor'; });
      const symptomLabels = (isLowLevel && !isHardError) ? [] : Patterns.matchSymptomPatterns(fullText, entry.httpStatus, entry.event);

      // Если есть глубокая цепочка Caused by:, проверяем правило специально на самой глубокой причине!
      let deepestCauseRule = causeMatches.length > 0 ? causeMatches[0].rule : null;
      if (entry.causedByLines && entry.causedByLines.length > 1) {
        const deepestText = entry.causedByLines[entry.causedByLines.length - 1].raw;
        const deepMatches = Patterns.matchRootCauseRules(deepestText).filter(function (m) { return m.matchType === 'cause'; });
        if (deepMatches.length > 0) {
          deepestCauseRule = deepMatches[0].rule;
        }
      }

      const isUpstreamProxySymptom = /rpc\s+error:\s*code\s*=\s*(?:Unavailable|DeadlineExceeded|Internal|Unknown|Unimplemented)\b|no\s+healthy\s+upstream|upstream\s+connect\s+error/i.test(fullText) &&
        (!entry.causedByLines || entry.causedByLines.length === 0);

      const isFailureText = !isLowLevel && /(?:exception|failed|failure|fatal|crash|abort|timeout|refused|exhausted|denied|expired|ошибка|сбой|отказ|таймаут|недоступ|ист[её]к)/i.test(fullText);
      const isErrorLike = isHardError || isUpstreamProxySymptom || (entry.level === 'UNKNOWN' && !benignNoise && (causeMatches.length > 0 || isFailureText));
      const isWarningLike = entry.level === 'WARN' && !benignNoise;
      const isPrecursor = precursorMatches.length > 0 && !benignNoise;

      return Object.assign({}, entry, {
        index: idx,
        fullText: fullText,
        causeMatches: causeMatches,
        precursorMatches: precursorMatches,
        bestCauseRule: isUpstreamProxySymptom ? null : deepestCauseRule,
        bestPrecursorRule: precursorMatches.length > 0 ? precursorMatches[0].rule : null,
        symptomLabels: symptomLabels,
        isPureSymptom: isUpstreamProxySymptom || ((symptomLabels.length > 0 || (isGatewayLayer(entry) && isHardError)) && !deepestCauseRule),
        benignNoise: benignNoise,
        isHardError: isHardError,
        isErrorLike: isErrorLike,
        isWarningLike: isWarningLike,
        isPrecursor: isPrecursor,
        isAnomaly: (isErrorLike || isWarningLike || isPrecursor) && !benignNoise,
        explicitNonImpact: false,
        selfRecovered: false,
        recoveryLine: null,
        isDecoy: false
      });
    });
  }

  function findLastBefore(entries, maxLine, pred) {
    for (let i = entries.length - 1; i >= 0; i--) {
      const e = entries[i];
      if (e.lineNumber >= maxLine) continue;
      if (pred(e)) return e;
    }
    return null;
  }

  /**
   * Распознаёт фоновые «ловушки» (decoys) в длинных логах:
   *  1) записи с явным флагом отсутствия влияния на запросы (`affectsRequests=false`, `optional=true`, «необязательные метрики»);
   *  2) одиночные самовосстановившиеся сбои компонента (`*_completed` / `reconnected` следом в том же компоненте + здоровая обработка 2xx),
   *     когда дальше в файле присутствует настоящий невосстановившийся инцидент.
   */
  function markDecoysAndRecovery(annotated) {
    const RECOVERY_RE = /(?:_completed$|_restored$|_recovered$|_reconnected$|_succeeded$|reconnected|recovered|restored|повторная\s+.*завершена|соединение\s+восстановлено|связь\s+восстановлена|успешно\s+переподключ)/i;

    // Индекс ошибок с 5xx и межузловых ошибок по traceId
    const tracesWithHardFailure = new Set();
    const traceErrorComponents = Object.create(null);
    for (let i = 0; i < annotated.length; i++) {
      const e = annotated[i];
      if (!e.isErrorLike) continue;
      for (let t = 0; t < e.traceIds.length; t++) {
        const tid = e.traceIds[t];
        traceErrorComponents[tid] = traceErrorComponents[tid] || new Set();
        traceErrorComponents[tid].add(e.component);
        if (e.httpStatus && e.httpStatus >= 500) {
          tracesWithHardFailure.add(tid);
        }
      }
    }

    // Индекс компонентов, чьи фоновые события явно помечены как неблокирующие (blocking=false / affectsRequests=false)
    const nonBlockingComponents = new Set();
    for (let i = 0; i < annotated.length; i++) {
      const e = annotated[i];
      const f = e.fields || {};
      if (f.blocking === 'false' || f.affectsrequests === 'false' || f.affects_requests === 'false' || f.nonblocking === 'true') {
        if (e.component && e.component !== 'unknown' && e.traceIds.length === 0) {
          nonBlockingComponents.add(e.component);
        }
      }
    }

    for (let i = 0; i < annotated.length; i++) {
      const e = annotated[i];
      if (!e.isErrorLike && !e.isWarningLike) continue;
      const f = e.fields || {};
      const explicitNonImpact =
        f.affectsrequests === 'false' ||
        f.affects_requests === 'false' ||
        f.blocking === 'false' ||
        f.critical === 'false' ||
        f.optional === 'true' ||
        f.nonblocking === 'true' ||
        f.impact === 'none' ||
        (e.traceIds.length === 0 && nonBlockingComponents.has(e.component)) ||
        /(?:необязательн\w+\s+метрик|optional\s+metrics|non-critical\s+telemetry|не\s+влияет\s+на\s+запросы)/i.test(e.fullText);

      e.explicitNonImpact = explicitNonImpact;

      if (!e.isErrorLike) continue;

      const hasCascadingTrace = e.traceIds.some(function (tid) {
        return tracesWithHardFailure.has(tid) || (traceErrorComponents[tid] && traceErrorComponents[tid].size > 1);
      });
      if (hasCascadingTrace) continue;

      // Проверяем быстрое восстановление того же компонента в ближайшем окне
      let recoveryEntry = null;
      const lookaheadEnd = Math.min(annotated.length, i + 22);
      for (let j = i + 1; j < lookaheadEnd; j++) {
        const nxt = annotated[j];
        const dt = timeDeltaSec(e, nxt);
        if (dt !== null && dt > 20) break;
        if (nxt.component === e.component && nxt.level === 'INFO') {
          const evText = (nxt.event ? nxt.event + ' ' : '') + nxt.message;
          if (RECOVERY_RE.test(evText)) {
            recoveryEntry = nxt;
            break;
          }
        }
      }

      if (recoveryEntry) {
        if (explicitNonImpact) {
          e.selfRecovered = true;
          e.recoveryLine = recoveryEntry.lineNumber;
        } else {
          // Без явного флага проверяем, что после восстановления запросы успешно обслуживались (2xx)
          let healthyAfter = 0;
          for (let j = recoveryEntry.index + 1; j < Math.min(annotated.length, recoveryEntry.index + 60); j++) {
            const nxt = annotated[j];
            if (nxt.isErrorLike && nxt.component === e.component) {
              healthyAfter = 0;
              break;
            }
            if (nxt.httpStatus && nxt.httpStatus >= 200 && nxt.httpStatus < 300 && (!nxt.fields || nxt.fields.path !== '/health')) {
              healthyAfter++;
              if (healthyAfter >= 1) break;
            }
          }
          if (healthyAfter >= 1) {
            e.selfRecovered = true;
            e.recoveryLine = recoveryEntry.lineNumber;
          }
        }
      }
    }

    const allErrors = annotated.filter(function (e) { return e.isErrorLike; });
    const realErrors = allErrors.filter(function (e) { return !e.explicitNonImpact && !e.selfRecovered; });

    if (realErrors.length > 0) {
      for (let i = 0; i < annotated.length; i++) {
        const e = annotated[i];
        if (e.isErrorLike && (e.explicitNonImpact || e.selfRecovered)) {
          e.isDecoy = true;
          // Помечаем связанный предвестник WARN непосредственно перед этой фоновой ловушкой в том же компоненте
          for (let p = i - 1; p >= Math.max(0, i - 4); p--) {
            const prev = annotated[p];
            const dt = timeDeltaSec(prev, e);
            if (prev.component === e.component && prev.isWarningLike && (dt === null || dt <= 10)) {
              prev.isDecoy = true;
            }
          }
        }
      }
    }
  }

  /**
   * Находит основной кластер ошибок (если в начале файла была одиночная ошибка, после которой сервис
   * успешно обработал запросы и работал спокойно >30с, а позже случился настоящий каскад).
   */
  function findMainIncidentOnset(errors, allAnnotated) {
    if (!errors || errors.length <= 1) return errors[0] || null;

    const clusters = [];
    let current = [errors[0]];

    for (let i = 1; i < errors.length; i++) {
      const prev = errors[i - 1];
      const curr = errors[i];
      const dt = timeDeltaSec(prev, curr);
      const gapLines = curr.lineNumber - prev.lineNumber;

      // Проверяем, были ли успешные запросы (2xx / reconnected / recovered) в промежутке
      let successesBetween = 0;
      if ((dt !== null && dt > 25) || gapLines > 8) {
        for (let k = prev.index + 1; k < curr.index; k++) {
          const mid = allAnnotated[k];
          if ((mid.httpStatus && mid.httpStatus >= 200 && mid.httpStatus < 300 && mid.fields.path !== '/health') ||
              /reconnected|recovered|восстановлен/i.test(mid.fullText)) {
            successesBetween++;
          }
        }
      }

      const isSeparated = (dt !== null ? dt > 30 : gapLines > 12) && successesBetween >= 1;
      if (isSeparated) {
        clusters.push(current);
        current = [curr];
      } else {
        current.push(curr);
      }
    }
    clusters.push(current);

    if (clusters.length === 1) return clusters[0][0];

    // Выбираем самый мощный кластер (по числу ошибок и уникальных компонентов)
    let bestCluster = clusters[0];
    let bestWeight = 0;
    for (let c = 0; c < clusters.length; c++) {
      const cl = clusters[c];
      const comps = new Set(cl.map(function (e) { return e.component; }));
      const w = cl.length * 10 + comps.size * 12;
      if (w > bestWeight) {
        bestWeight = w;
        bestCluster = cl;
      }
    }
    return bestCluster[0];
  }

  function extractHostFromValue(val) {
    if (!val) return null;
    const s = String(val).trim();
    if (!s) return null;
    // URL / DSN / JDBC: https://host:port/path, postgres://user:pass@host:5432/db, jdbc:postgresql://host:5432/db
    const uriMatch = s.match(/^[a-z][a-z0-9+.:-]*:\/\/(?:[^@\/\s]+@)?([A-Za-z0-9.-]+)(?::\d+)?(?:[\/?#]|$)/i);
    if (uriMatch && uriMatch[1]) return uriMatch[1].toLowerCase();
    // Bare hostname:port or hostname with dot
    const bareMatch = s.match(/^([A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9-]+)+)(?::\d+)?$/);
    if (bareMatch && bareMatch[1]) return bareMatch[1].toLowerCase();
    return null;
  }

  function extractEndpointField(entry) {
    if (!entry || !entry.fields) return null;
    const f = entry.fields;
    const keys = ['url', 'dsn', 'jdbcurl', 'connectionstring', 'endpoint', 'uri', 'host', 'target'];
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (f[k]) {
        const host = extractHostFromValue(f[k]);
        if (host) return { key: k, raw: String(f[k]), host: host };
      }
    }
    return null;
  }

  function levenshteinDistance(a, b) {
    if (!a || !b) return 99;
    if (a === b) return 0;
    const m = a.length;
    const n = b.length;
    if (Math.abs(m - n) > 4 || m > 90 || n > 90) return 99;
    let prev = new Array(n + 1);
    let curr = new Array(n + 1);
    for (let j = 0; j <= n; j++) prev[j] = j;
    for (let i = 1; i <= m; i++) {
      curr[0] = i;
      const ca = a.charCodeAt(i - 1);
      for (let j = 1; j <= n; j++) {
        const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
        curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      }
      const tmp = prev;
      prev = curr;
      curr = tmp;
    }
    return prev[n];
  }

  /**
   * Структурный детектор глубинных первопричин.
   */
  function detectStructuralRootCause(annotated, errors) {
    if (!errors || errors.length === 0) return null;

    // 1. Ошибочное обновление конфигурации: oldHost -> newHost -> DNS / connection error на тот же newHost
    const hostChanges = annotated.filter(function (e) {
      return e.fields && e.fields.newhost && (!e.fields.oldhost || e.fields.oldhost !== e.fields.newhost);
    });
    for (let hc = 0; hc < hostChanges.length; hc++) {
      const hostChange = hostChanges[hc];
      const newHost = hostChange.fields.newhost;
      const matchingDnsErr = errors.find(function (err) {
        return err.lineNumber > hostChange.lineNumber &&
          (!hostChange.service || !err.service || hostChange.service === err.service) &&
          ((err.fields && err.fields.host === newHost) || err.fullText.indexOf(newHost) !== -1) &&
          (err.bestCauseRule && (err.bestCauseRule.id === 'dns_network' || err.bestCauseRule.id === 'db_connection_failed') ||
            /unknownhost|name_resolution_failed|имя\s+узла\s+не\s+найдено|connection\s+refused/i.test(err.fullText));
      });
      if (matchingDnsErr) {
        const reloadStart = findLastBefore(annotated, hostChange.lineNumber, function (e) {
          const sameSvc = !hostChange.service || !e.service || hostChange.service === e.service;
          return sameSvc && (hostChange.lineNumber - e.lineNumber <= 15) && e.event === 'config_reload_started';
        });
        return {
          ruleId: 'config_bad_host',
          category: 'Конфигурация / DNS',
          title: 'Ошибочное обновление конфигурации: неверное имя хоста (' +
            (hostChange.fields.oldhost ? hostChange.fields.oldhost + ' → ' : '') + newHost + ')',
          rootEvent: hostChange,
          firstErrorEvent: matchingDnsErr,
          precursorEvents: reloadStart ? [reloadStart] : [],
          extraEvidence: [],
          confidence: 98,
          linkReason: 'применённый хост "' + newHost + '" не найден (DNS / UnknownHostException)',
          recommendation: 'Исправить имя хоста в конфигурации (вернуть "' + (hostChange.fields.oldhost || 'корректный адрес') + '") и добавить проверку доступности перед применением настроек.'
        };
      }
    }

    // 1b. Ошибочное обновление порта или URL в конфигурации: oldPort -> newPort / oldUrl -> newUrl
    const endpointChanges = annotated.filter(function (e) {
      if (!e.fields) return false;
      const badPort = e.fields.newport && (!e.fields.oldport || e.fields.oldport !== e.fields.newport);
      const badUrl = (e.fields.newurl && e.fields.oldurl !== e.fields.newurl) || (e.fields.newendpoint && e.fields.oldendpoint !== e.fields.newendpoint);
      return Boolean(badPort || badUrl);
    });
    for (let ec = 0; ec < endpointChanges.length; ec++) {
      const epChange = endpointChanges[ec];
      const targetVal = epChange.fields.newport || epChange.fields.newurl || epChange.fields.newendpoint;
      const oldVal = epChange.fields.oldport || epChange.fields.oldurl || epChange.fields.oldendpoint;
      const matchingNetErr = errors.find(function (err) {
        return err.lineNumber > epChange.lineNumber &&
          ((err.fields && (err.fields.port === targetVal || err.fields.url === targetVal || err.fields.endpoint === targetVal)) ||
            err.fullText.indexOf(targetVal) !== -1) &&
          (err.bestCauseRule && (err.bestCauseRule.id === 'dns_network' || err.bestCauseRule.id === 'db_connection_failed' || err.bestCauseRule.id === 'upstream_timeout'));
      });
      if (matchingNetErr) {
        return {
          ruleId: 'config_bad_endpoint',
          category: 'Конфигурация / Сеть',
          title: 'Ошибочное обновление сетевого адреса/порта в конфигурации (' + (oldVal ? oldVal + ' → ' : '') + targetVal + ')',
          rootEvent: epChange,
          firstErrorEvent: matchingNetErr,
          precursorEvents: [],
          extraEvidence: [],
          confidence: 98,
          linkReason: 'после смены параметра на "' + targetVal + '" соединение завершилось ошибкой',
          recommendation: 'Вернуть корректный порт/URL ("' + (oldVal || 'рабочий адрес') + '") и проверять сетевую доступность при выкатке конфигурации.'
        };
      }
    }

    // 1c. Опечатка в URL / DSN / host в INFO-конфиге без явных oldHost/newHost (сравнение со стабильным началом)
    const knownWorkingHosts = [];
    const configEndpointChanges = [];
    for (let i = 0; i < annotated.length; i++) {
      const e = annotated[i];
      if (e.level !== 'INFO') continue;
      const ep = extractEndpointField(e);
      if (!ep) continue;
      const isConfigChange =
        (e.event && /config_(?:applied|updated|reloaded|changed)/i.test(e.event)) ||
        (e.rawComponent && /^config$/i.test(e.rawComponent) && (!e.event || !/started|loading/i.test(e.event)));
      if (isConfigChange) {
        configEndpointChanges.push({ entry: e, ep: ep });
      } else if (!e.isErrorLike) {
        knownWorkingHosts.push({ lineNumber: e.lineNumber, service: e.service, host: ep.host, raw: ep.raw });
      }
    }
    for (let ci = 0; ci < configEndpointChanges.length; ci++) {
      const cfg = configEndpointChanges[ci].entry;
      const ep = configEndpointChanges[ci].ep;
      const matchingHostErr = errors.find(function (err) {
        if (err.lineNumber <= cfg.lineNumber) return false;
        if (cfg.service && err.service && cfg.service !== err.service) return false;
        const errEp = extractEndpointField(err);
        const mentionsHost =
          (errEp && (errEp.host === ep.host || errEp.raw === ep.raw)) ||
          err.fullText.toLowerCase().indexOf(ep.host) !== -1 ||
          err.fullText.toLowerCase().indexOf(ep.raw.toLowerCase()) !== -1;
        if (!mentionsHost) return false;
        return Boolean(
          (err.bestCauseRule && (err.bestCauseRule.id === 'dns_network' || err.bestCauseRule.id === 'db_connection_failed')) ||
          /unknownhost|name_resolution_failed|name\s+or\s+service\s+not\s+known|could\s+not\s+translate\s+host|имя\s+узла\s+не\s+найдено|connection\s+refused/i.test(err.fullText)
        );
      });
      if (matchingHostErr) {
        let prevWorking = null;
        let bestDist = 99;
        for (let w = 0; w < knownWorkingHosts.length; w++) {
          const wh = knownWorkingHosts[w];
          if (wh.lineNumber >= cfg.lineNumber) continue;
          if (cfg.service && wh.service && cfg.service !== wh.service) continue;
          if (wh.host === ep.host) continue;
          const dist = levenshteinDistance(wh.host, ep.host);
          if (dist >= 1 && dist <= 3 && dist < bestDist) {
            bestDist = dist;
            prevWorking = wh;
          }
        }
        const reloadStart = findLastBefore(annotated, cfg.lineNumber, function (e) {
          const sameSvc = !cfg.service || !e.service || cfg.service === e.service;
          return sameSvc && (cfg.lineNumber - e.lineNumber <= 15) && e.event === 'config_reload_started';
        });
        return {
          ruleId: 'config_bad_host',
          category: 'Конфигурация / DNS',
          title: 'Ошибочное обновление конфигурации (' + ep.key + '): неверное имя хоста (' +
            (prevWorking ? prevWorking.host + ' → ' : '') + ep.host + ')',
          rootEvent: cfg,
          firstErrorEvent: matchingHostErr,
          precursorEvents: reloadStart ? [reloadStart] : [],
          extraEvidence: [],
          confidence: 98,
          linkReason: 'применённый в конфигурации хост "' + ep.host + '"' +
            (prevWorking ? ' (опечатка относительно рабочего "' + prevWorking.host + '")' : '') +
            ' не разрешается по DNS',
          recommendation: 'Исправить адрес в конфигурации (вернуть "' + (prevWorking ? prevWorking.raw : 'корректный адрес') + '") и добавить валидацию хоста/DSN перед применением настроек.'
        };
      }
    }

    // 2. Ошибочное обновление таймаута в конфигурации: oldTimeoutMs -> newTimeoutMs -> SocketTimeoutException
    const timeoutChanges = annotated.filter(function (e) {
      if (!e.fields || !e.fields.newtimeoutms) return false;
      const oldT = parseFloat(e.fields.oldtimeoutms);
      const newT = parseFloat(e.fields.newtimeoutms);
      return !Number.isNaN(newT) && (Number.isNaN(oldT) || newT < oldT * 0.5);
    });
    for (let tc = 0; tc < timeoutChanges.length; tc++) {
      const timeoutChange = timeoutChanges[tc];
      const newT = timeoutChange.fields.newtimeoutms;
      const matchingTimeoutErr = errors.find(function (err) {
        const sameSvc = !timeoutChange.service || !err.service || timeoutChange.service === err.service;
        return err.lineNumber > timeoutChange.lineNumber && sameSvc &&
          /timeout|таймаут|превышено\s+время\s+ожидания/i.test(err.fullText) &&
          (err.fields.timeoutms
            ? Number(err.fields.timeoutms) === Number(newT)
            : Boolean(hasSharedTrace(timeoutChange, err)));
      });
      if (matchingTimeoutErr) {
        return {
          ruleId: 'config_bad_timeout',
          category: 'Конфигурация / Таймауты',
          title: 'Некорректное обновление таймаута в конфигурации (' +
            (timeoutChange.fields.oldtimeoutms ? timeoutChange.fields.oldtimeoutms + ' мс → ' : '') + newT + ' мс)',
          rootEvent: timeoutChange,
          firstErrorEvent: matchingTimeoutErr,
          precursorEvents: [],
          extraEvidence: [],
          confidence: 98,
          linkReason: 'новый лимит timeoutMs=' + newT + ' мс меньше реального времени ответа внешнего сервиса',
          recommendation: 'Вернуть адекватное значение timeoutMs (например, ' + (timeoutChange.fields.oldtimeoutms || '5000') + ' мс) и добавить валидацию минимального порога таймаутов.'
        };
      }
    }

    // 3. Несовместимая миграция схемы БД (ALTER TABLE RENAME/DROP COLUMN) -> SQL column/table does not exist
    const schemaErr = errors.find(function (err) {
      return /does\s+not\s+exist|sqlstate\s*=\s*42703|42p01/i.test(err.fullText);
    });
    if (schemaErr) {
      const migrationDone = findLastBefore(annotated, schemaErr.lineNumber, function (e) {
        const sameSvc = !schemaErr.service || !e.service || schemaErr.service === e.service;
        return sameSvc &&
          ((e.event && /migration_completed/i.test(e.event)) || /alter\s+table.{0,40}(?:rename|drop)/i.test(e.fullText));
      });
      const migrationStart = findLastBefore(annotated, migrationDone ? migrationDone.lineNumber : schemaErr.lineNumber, function (e) {
        const sameSvc = !schemaErr.service || !e.service || schemaErr.service === e.service;
        return sameSvc && e.event && /migration_started/i.test(e.event);
      });
      const migrationEv = migrationDone || migrationStart;
      if (migrationEv) {
        const scriptVal = (migrationEv.fields && migrationEv.fields.script) || (migrationStart && migrationStart.fields && migrationStart.fields.script);
        const scriptInfo = scriptVal ? ' (' + scriptVal + ')' : '';
        return {
          ruleId: 'db_breaking_migration',
          category: 'База данных / Миграция',
          title: 'Несовместимая миграция схемы БД: изменение/переименование колонки' + scriptInfo,
          rootEvent: migrationEv,
          firstErrorEvent: schemaErr,
          precursorEvents: (migrationStart && migrationStart.lineNumber < migrationEv.lineNumber) ? [migrationStart] : [],
          extraEvidence: [],
          confidence: 98,
          linkReason: 'после миграции SQL-запросы приложения обращаются к отсутствующей колонке',
          recommendation: 'Откатить или поддержать обратную совместимость миграции (добавить новую колонку без удаления/переименования старой до обновления кода сервиса).'
        };
      }

      // 3a. Пропущенная миграция схемы БД при релизе (migration_skipped / runMigrations=false + actualVersion < expectedVersion)
      const migrationSkipped = findLastBefore(annotated, schemaErr.lineNumber, function (e) {
        return e.event === 'migration_skipped' || (e.fields && e.fields.runmigrations === 'false');
      });
      const schemaMismatchInfo = findLastBefore(annotated, schemaErr.lineNumber, function (e) {
        return e.fields && e.fields.actualversion && e.fields.expectedversion &&
          e.fields.actualversion !== e.fields.expectedversion;
      });
      if (migrationSkipped || schemaMismatchInfo) {
        const rootMig = migrationSkipped || schemaMismatchInfo;
        const releaseBefore = findLastBefore(annotated, rootMig.lineNumber, function (e) {
          return e.event === 'release_activated' ||
            Boolean(e.fields && e.fields.newversion && e.fields.oldversion && e.fields.oldversion !== e.fields.newversion);
        });
        const verDetail = schemaMismatchInfo
          ? ' (версия схемы ' + schemaMismatchInfo.fields.actualversion + ', требуется ' + schemaMismatchInfo.fields.expectedversion + ')'
          : '';
        return {
          ruleId: 'db_migration_skipped',
          category: 'База данных / Миграция',
          title: 'Пропущена миграция схемы БД при обновлении приложения' + verDetail,
          rootEvent: rootMig,
          firstErrorEvent: schemaErr,
          precursorEvents: releaseBefore ? [releaseBefore] : [],
          extraEvidence: (migrationSkipped && schemaMismatchInfo && schemaMismatchInfo.lineNumber !== migrationSkipped.lineNumber)
            ? [{ event: schemaMismatchInfo, role: 'context', roleLabel: 'Несовпадение версии схемы' }]
            : [],
          confidence: 99,
          linkReason: 'новая версия приложения запущена с отключёнными миграциями (runMigrations=false)' + verDetail + ', колонка отсутствует в БД',
          recommendation: 'Применить недостающие миграции схемы БД перед запуском новой версии приложения и блокировать старт сервиса при несовпадении версии схемы.'
        };
      }
    }

    // 3b. Межсервисный каскадный сбой из-за несовместимой версии схемы событий при релизе (Deployment / schema_selected -> UnsupportedSchemaVersionException -> DLQ -> 504)
    const decodeErr = errors.find(function (err) {
      return err.event === 'message_decode_failed' ||
        /unsupportedschemaversionexception|schemamismatchexception|версия\s+схемы\s+не\s+поддерживается|несовместим\w+\s+верси\w+\s+схемы/i.test(err.fullText);
    });
    if (decodeErr) {
      const schemaChangeEv = findLastBefore(annotated, decodeErr.lineNumber, function (e) {
        return e.event === 'schema_selected' ||
          Boolean(e.fields && e.fields.newschemaversion && e.fields.oldschemaversion !== e.fields.newschemaversion);
      });
      const releaseEv = findLastBefore(annotated, (schemaChangeEv ? schemaChangeEv.lineNumber : decodeErr.lineNumber), function (e) {
        return e.event === 'release_activated' ||
          Boolean(e.fields && e.fields.newversion && e.fields.oldversion && e.fields.oldversion !== e.fields.newversion);
      });
      const consumerSchemaEv = findLastBefore(annotated, decodeErr.lineNumber, function (e) {
        return !e.isErrorLike && (e.event === 'schema_supported' || Boolean(e.fields && e.fields.supportedversion));
      });

      if (schemaChangeEv || releaseEv) {
        const rootEv = schemaChangeEv || releaseEv;
        const oldSchema = schemaChangeEv && schemaChangeEv.fields && schemaChangeEv.fields.oldschemaversion;
        const newSchema = (schemaChangeEv && schemaChangeEv.fields && schemaChangeEv.fields.newschemaversion) ||
          (decodeErr.fields && decodeErr.fields.schemaversion);
        const suppSchema = (decodeErr.fields && decodeErr.fields.supportedversion) ||
          (consumerSchemaEv && consumerSchemaEv.fields && consumerSchemaEv.fields.supportedversion);
        const topicName = (schemaChangeEv && schemaChangeEv.fields && schemaChangeEv.fields.topic) ||
          (decodeErr.fields && decodeErr.fields.topic);

        const relText = (releaseEv && releaseEv.fields && releaseEv.fields.oldversion && releaseEv.fields.newversion)
          ? (' после релиза ' + releaseEv.fields.oldversion + ' → ' + releaseEv.fields.newversion)
          : '';
        const verText = (newSchema && suppSchema)
          ? (' (schemaVersion=' + (oldSchema ? oldSchema + ' → ' : '') + newSchema + ', потребитель поддерживает v' + suppSchema + ')')
          : '';

        const overrideComp = (releaseEv && schemaChangeEv && releaseEv.component !== schemaChangeEv.component)
          ? (releaseEv.component + ' / ' + schemaChangeEv.component)
          : rootEv.component;

        const extraEv = [];
        if (consumerSchemaEv && consumerSchemaEv.lineNumber > rootEv.lineNumber && consumerSchemaEv.lineNumber < decodeErr.lineNumber) {
          extraEv.push({ event: consumerSchemaEv, role: 'context', roleLabel: 'Схема потребителя (v' + (suppSchema || '1') + ')' });
        }

        return {
          ruleId: 'event_schema_mismatch',
          category: 'Каскадный сбой сервисов / Контракт событий',
          title: 'Несовместимое обновление схемы событий' + relText + verText + ' — каскадный сбой сервисов',
          rootEvent: rootEv,
          overrideComponent: overrideComp,
          firstErrorEvent: decodeErr,
          precursorEvents: (releaseEv && schemaChangeEv && releaseEv.lineNumber < schemaChangeEv.lineNumber) ? [releaseEv] : [],
          extraEvidence: extraEv,
          confidence: 99,
          linkReason: 'события в «' + (topicName || 'очереди') + '» публикуются в schemaVersion=' + (newSchema || '2') + ', которую не поддерживает «' + decodeErr.component + '» (v' + (suppSchema || '1') + ')',
          extraNarrative: 'Активация нового релиза отправителя переключила исходящие сообщения' +
            (topicName ? ' в очереди «' + topicName + '»' : '') +
            ' на схему v' + (newSchema || '2') + ', тогда как обработчик «' + decodeErr.component +
            '» остался на версии v' + (suppSchema || '1') +
            (consumerSchemaEv ? ' (строка #' + consumerSchemaEv.lineNumber + ')' : '') +
            '. Из-за ошибки декодирования брокер отправлял сообщения в DLQ, а вызывающий сервис завершал запросы по таймауту ожидания результата (HTTP 504).',
          recommendation: 'Соблюдать порядок совместимого релиза (сначала обновить потребитель «' + decodeErr.component + '» для поддержки новой версии схемы, и только затем переключать отправителя на v' + (newSchema || '2') + ').'
        };
      }
    }

    // 4. Утечка подключений / слотов в пуле БД (обобщённый парный цикл open/acquire -> work -> close/release) vs Удержание пула долгими запросами
    const poolTimeoutErr = errors.find(function (err) {
      return err.event === 'connection_acquire_timeout' ||
        err.event === 'slot_wait_timeout' ||
        (err.bestCauseRule && err.bestCauseRule.id === 'db_pool_exhausted');
    });
    if (poolTimeoutErr) {
      const acquiredByRes = Object.create(null);
      const completedTraces = new Set();
      let observedCloseEvent = null;

      function getPoolResourceId(ev) {
        if (!ev || !ev.fields) return null;
        return ev.fields.connectionid || ev.fields.slotid || ev.fields.leaseid || ev.fields.handleid || null;
      }

      for (let i = 0; i < annotated.length; i++) {
        const e = annotated[i];
        if (e.lineNumber >= poolTimeoutErr.lineNumber) break;
        const rid = getPoolResourceId(e);
        if (rid && e.event) {
          if (/(?:^|_)(?:acquired|opened|borrowed|checked_out|allocated|leased)$/i.test(e.event)) {
            acquiredByRes[rid] = { entry: e, id: rid };
          } else if (/(?:^|_)(?:released|closed|returned|checked_in|freed)$/i.test(e.event)) {
            delete acquiredByRes[rid];
            observedCloseEvent = e.event;
          }
        }
        if (e.event === 'request_completed' && e.traceIds.length > 0) {
          e.traceIds.forEach(function (t) { completedTraces.add(t); });
        }
      }

      const unreturned = Object.keys(acquiredByRes).map(function (k) { return acquiredByRes[k]; })
        .sort(function (a, b) { return a.entry.lineNumber - b.entry.lineNumber; });

      // Истинная утечка: запрос уже завершился (request_completed), а парного закрытия (released/closed) НЕ было!
      const leakedItems = unreturned.filter(function (item) {
        const le = item.entry;
        return le.traceIds.length === 0 || le.traceIds.some(function (t) { return completedTraces.has(t); });
      });

      const maxConns = parseInt((poolTimeoutErr.fields && (poolTimeoutErr.fields.maxconnections || poolTimeoutErr.fields.active)) || '0', 10);
      if (leakedItems.length >= 2 || (maxConns === 1 && leakedItems.length === 1)) {
        const leakedEntries = leakedItems.map(function (it) { return it.entry; });
        const leakTraces = new Set();
        leakedEntries.forEach(function (le) {
          le.traceIds.forEach(function (t) { leakTraces.add(t); });
        });
        const leakPaths = new Set();
        const leakServices = new Set();
        let firstLeakHandlerEv = null;
        for (let i = 0; i < annotated.length; i++) {
          const e = annotated[i];
          const inLeakTrace = e.traceIds.some(function (t) { return leakTraces.has(t); });
          if (!inLeakTrace) continue;
          if (e.fields && e.fields.path) leakPaths.add(e.fields.path);
          if (e.rawComponent && !/^(?:http|dbpool|dbclient)$/i.test(e.rawComponent)) {
            leakServices.add(e.component);
            if (!firstLeakHandlerEv) firstLeakHandlerEv = e;
          }
        }
        const waitWarn = annotated.find(function (e) {
          return e.lineNumber < poolTimeoutErr.lineNumber && e.event &&
            /(?:waiting_for_connection|waiting_slot|pool_wait|slot_wait)/i.test(e.event);
        });
        const dbProbe = annotated.find(function (e) {
          return e.event === 'independent_db_check' || /отдельная\s+проверка\s+вне\s+пула/i.test(e.fullText);
        });
        const connNames = leakedItems.map(function (it) { return it.id; }).join(', ');
        const pathHint = leakPaths.size > 0 ? Array.from(leakPaths).join(', ') : '';
        const compHint = leakServices.size > 0 ? Array.from(leakServices).join(', ') : poolTimeoutErr.component;
        const closeLabel = observedCloseEvent || 'connection_released';

        const precursors = [leakedEntries[0]];
        if (firstLeakHandlerEv && firstLeakHandlerEv.lineNumber !== leakedEntries[0].lineNumber && firstLeakHandlerEv.lineNumber < poolTimeoutErr.lineNumber) {
          precursors.push(firstLeakHandlerEv);
        }
        if (waitWarn && waitWarn.lineNumber < poolTimeoutErr.lineNumber) precursors.push(waitWarn);

        return {
          ruleId: 'db_connection_leak',
          category: 'База данных / Утечка подключений',
          title: 'Утечка подключений/слотов БД и исчерпание пула (' + connNames + ' не возвращены' + (pathHint ? ' в ' + pathHint : '') + ')',
          rootEvent: poolTimeoutErr,
          overrideComponent: leakServices.size > 0 ? (compHint + ' / ' + poolTimeoutErr.component) : poolTimeoutErr.component,
          firstErrorEvent: poolTimeoutErr,
          precursorEvents: precursors,
          extraEvidence: dbProbe ? [{ event: dbProbe, role: 'context', roleLabel: 'Проверка БД (БД жива)' }] : [],
          confidence: 99,
          linkReason: 'ресурсы пула ' + connNames + ' выданы и не закрыты (' + closeLabel + ') после завершения запросов' + (pathHint ? ' ' + pathHint : ''),
          extraNarrative: 'Запросы с утечкой (' + Array.from(leakTraces).join(', ') + (pathHint ? ', путь ' + pathHint : '') + ') получили ресурсы ' + connNames + ' и завершились без события ' + closeLabel + ', исчерпав пул (' + leakedEntries.length + '/' + (poolTimeoutErr.fields.maxconnections || leakedEntries.length) + ').' +
            (dbProbe ? ' Отдельная проверка вне пула (строка #' + dbProbe.lineNumber + ') подтверждает, что сама база данных исправна.' : ''),
          recommendation: 'Гарантировать возврат ресурса в пул (' + closeLabel + ' / finally) в обработчике ' + (pathHint || compHint) + ' и включить детектирование утечек в пуле (leakDetectionThreshold).'
        };
      }
    }

    // 5. Исчерпание inodes на диске (ENOSPC + freeInodes=0 при наличии свободных ГБ)
    const enospcErr = errors.find(function (err) {
      return /enospc|no\s+space\s+left\s+on\s+device/i.test(err.fullText);
    });
    if (enospcErr) {
      const inodeZeroEv = annotated.find(function (e) {
        return e.fields && e.fields.freeinodes === '0';
      });
      const inodeLowEv = annotated.find(function (e) {
        if (!e.fields || e.fields.freeinodes === undefined) return false;
        const n = parseInt(e.fields.freeinodes, 10);
        return !Number.isNaN(n) && n > 0 && n <= 50 && e.lineNumber < enospcErr.lineNumber;
      });
      const tempLeakEv = annotated.find(function (e) {
        return e.lineNumber < enospcErr.lineNumber &&
          (e.event === 'temp_file_created' || /не\s+удаляется\s+после\s+отправки/i.test(e.fullText));
      });
      if (inodeZeroEv || inodeLowEv) {
        const gb = (inodeZeroEv && inodeZeroEv.fields.freespacegb) || (inodeLowEv && inodeLowEv.fields.freespacegb);
        const totalIn = (inodeZeroEv && inodeZeroEv.fields.totalinodes) || (inodeLowEv && inodeLowEv.fields.totalinodes);
        return {
          ruleId: 'disk_inodes_exhausted',
          category: 'Файловая система / Inodes',
          title: 'Исчерпание индексных дескрипторов (inodes: 0' + (totalIn ? '/' + totalIn : '') + ')' +
            (gb ? ' при ' + gb + ' ГБ свободного места' : ''),
          rootEvent: enospcErr,
          firstErrorEvent: enospcErr,
          precursorEvents: [inodeLowEv, tempLeakEv].filter(Boolean),
          extraEvidence: inodeZeroEv ? [{ event: inodeZeroEv, role: 'root_cause', roleLabel: 'Подтверждение (freeInodes=0)' }] : [],
          confidence: 99,
          linkReason: 'создание новых файлов заблокировано из-за freeInodes=0 (ENOSPC)',
          extraNarrative: 'Несмотря на наличие ' + (gb ? gb + ' ГБ' : 'достаточного') + ' свободного места на диске, накопление неудаляемых временных файлов полностью исчерпало лимит inodes (' + (inodeZeroEv ? 'строка #' + inodeZeroEv.lineNumber : 'freeInodes=0') + ').',
          recommendation: 'Очистить старые временные файлы в каталоге спула, добавить их удаление после обработки и мониторинг свободных inodes.'
        };
      }
    }

    // 6. Состояние гонки (Race Condition): negative_stock_detected / balance < 0 после конкурентных записей
    const negStockErr = errors.find(function (err) {
      return err.event === 'negative_stock_detected' || /отрицательный\s+остаток|нарушение\s+целостности/i.test(err.fullText);
    });
    if (negStockErr) {
      const negUpdate = findLastBefore(annotated, negStockErr.lineNumber, function (e) {
        return Boolean(e.fields && e.fields.newavailable && parseInt(e.fields.newavailable, 10) < 0);
      });
      const checksBefore = annotated.filter(function (e) {
        return e.lineNumber < (negUpdate ? negUpdate.lineNumber : negStockErr.lineNumber) &&
          e.event === 'stock_checked' &&
          (!negUpdate || !negUpdate.fields.sku || e.fields.sku === negUpdate.fields.sku);
      });
      const raceChecks = checksBefore.length >= 2 ? checksBefore.slice(-2) : [];
      if (negUpdate) {
        return {
          ruleId: 'race_condition_integrity',
          category: 'Конкурентность / Целостность данных',
          title: 'Состояние гонки (Race Condition) при конкурентном списании остатка' +
            (negUpdate.fields.sku ? ' (' + negUpdate.fields.sku + ', остаток ' + negUpdate.fields.newavailable + ')' : ''),
          rootEvent: negUpdate,
          overrideComponent: raceChecks.length > 0 ? (raceChecks[0].component + ' / ' + negUpdate.component) : negUpdate.component,
          firstErrorEvent: negStockErr,
          precursorEvents: raceChecks,
          extraEvidence: [],
          confidence: 98,
          linkReason: 'два параллельных запроса прочитали один остаток и увели баланс в ' + negUpdate.fields.newavailable,
          extraNarrative: 'Конкурентные запросы (' + raceChecks.map(function (c) { return c.traceIds[0] || ('#' + c.lineNumber); }).join(' и ') + ') одновременно прочитали остаток без блокировки и списали товар до отрицательного значения (строка #' + negUpdate.lineNumber + '), что вызвало аварийную блокировку сервиса в AuditWorker (строка #' + negStockErr.lineNumber + ').',
          recommendation: 'Выполнять проверку и списание остатка атомарно в одной транзакции (SELECT ... FOR UPDATE или UPDATE ... WHERE available >= qty).'
        };
      }
    }

    // 7. Шторм повторных запросов (Retry Storm): backoffMs=0 + серия ретраев -> reco_overloaded
    const overloadErr = errors.find(function (err) {
      return err.event === 'reco_overloaded' || /слишком\s+много\s+одновременных\s+соединений|мгновенных\s+ретраев/i.test(err.fullText);
    });
    if (overloadErr) {
      const zeroBackoffEv = findLastBefore(annotated, overloadErr.lineNumber, function (e) {
        return Boolean(e.fields && e.fields.backoffms === '0');
      });
      const timeoutWarn = findLastBefore(annotated, overloadErr.lineNumber, function (e) {
        return !e.isDecoy && (e.event === 'reco_timeout' || /таймаут\s+ответа/i.test(e.fullText));
      });
      if (zeroBackoffEv || timeoutWarn) {
        const target = (zeroBackoffEv && zeroBackoffEv.fields.target) || 'зависимый сервис';
        return {
          ruleId: 'retry_storm',
          category: 'Устойчивость / Retry Storm',
          title: 'Шторм повторных запросов к «' + target + '» из-за мгновенных ретраев (backoffMs=0)',
          rootEvent: overloadErr,
          overrideComponent: zeroBackoffEv ? (zeroBackoffEv.component + ' / ' + overloadErr.component) : overloadErr.component,
          firstErrorEvent: overloadErr,
          precursorEvents: [zeroBackoffEv, timeoutWarn].filter(Boolean).sort(function (a, b) { return a.lineNumber - b.lineNumber; }),
          extraEvidence: [],
          confidence: 98,
          linkReason: 'мгновенные ретраи без задержки (backoffMs=0) перегрузили ' + target + ' (503)',
          recommendation: 'Настроить экспоненциальный backoff с джиттером (jitter), ограничить maxRetries и добавить circuit breaker.'
        };
      }
    }

    // 8. Голодание / взаимная блокировка общего пула потоков (Thread-Pool Starvation: Future.get в том же пуле)
    const subtaskTimeoutErr = errors.find(function (err) {
      return err.event === 'subtask_timeout' || /ожидания\s+подзадачи\s+из\s+пула/i.test(err.fullText);
    });
    if (subtaskTimeoutErr) {
      const poolInit = findLastBefore(annotated, subtaskTimeoutErr.lineNumber, function (e) {
        return Boolean(e.fields && e.fields.poolsize);
      });
      const queuedSubtask = findLastBefore(annotated, subtaskTimeoutErr.lineNumber, function (e) {
        return e.event === 'subtask_submitted' && Boolean(e.fields && parseInt(e.fields.queuedtasks, 10) > 0);
      });
      return {
        ruleId: 'thread_pool_starvation',
        category: 'Конкурентность / Пул потоков',
        title: 'Взаимная блокировка (Thread-Pool Starvation) общего пула потоков' +
          (poolInit && poolInit.fields.poolname ? ' «' + poolInit.fields.poolname + '» (poolSize=' + poolInit.fields.poolsize + ')' : ''),
        rootEvent: subtaskTimeoutErr,
        firstErrorEvent: subtaskTimeoutErr,
        precursorEvents: [poolInit, queuedSubtask].filter(Boolean).sort(function (a, b) { return a.lineNumber - b.lineNumber; }),
        extraEvidence: [],
        confidence: 98,
        linkReason: 'все потоки пула заняты родительскими задачами, ожидающими Future.get подзадач из того же пула',
        recommendation: 'Вынести подзадачи в отдельный пул потоков или перевести расчёт на неблокирующий асинхронный пайплайн без Future.get внутри общего пула.'
      };
    }

    // 9. Переполнение 32-битного INT4 счётчика БД (sqlState=22003 / integer out of range)
    const intOverflowErr = errors.find(function (err) {
      return /integer\s+out\s+of\s+range|sqlstate\s*=\s*22003/i.test(err.fullText);
    });
    if (intOverflowErr) {
      const seqInfo = findLastBefore(annotated, intOverflowErr.lineNumber, function (e) {
        return e.event === 'sequence_checked' || /int4|currentseq/i.test(e.fullText);
      });
      const maxTxEv = findLastBefore(annotated, intOverflowErr.lineNumber, function (e) {
        return Boolean(e.fields && e.fields.txid === '2147483647');
      });
      return {
        ruleId: 'db_integer_overflow',
        category: 'База данных / Переполнение типа',
        title: 'Переполнение 32-битного целочисленного счётчика (INT4, максимум 2147483647)',
        rootEvent: intOverflowErr,
        firstErrorEvent: intOverflowErr,
        precursorEvents: [seqInfo, maxTxEv].filter(Boolean).sort(function (a, b) { return a.lineNumber - b.lineNumber; }),
        extraEvidence: [],
        confidence: 99,
        linkReason: 'последовательность транзакций достигла верхнего предела signed 32-bit INT4 (sqlState=22003)',
        recommendation: 'Мигрировать колонку ID и sequence таблицы на тип BIGINT (INT8, 64-bit) и настроить алерт при >75% заполнения INT4-последовательностей.'
      };
    }

    // 10. Изменение контракта API партнёра -> ошибка десериализации JSON
    const deserErr = errors.find(function (err) {
      return err.event === 'deserialization_failed' || /mismatchedinputexception|ошибка\s+разбора\s+json/i.test(err.fullText);
    });
    if (deserErr) {
      const partnerNotice = findLastBefore(annotated, deserErr.lineNumber, function (e) {
        return e.event === 'partner_notice' || /обновлена\s+версия\s+api/i.test(e.fullText);
      });
      const badPayload = findLastBefore(annotated, deserErr.lineNumber, function (e) {
        return Boolean(hasSharedTrace(e, deserErr)) &&
          (e.event === 'api_response' || Boolean(e.fields && e.fields.payloadsnippet));
      });
      return {
        ruleId: 'data_serialization',
        category: 'Данные / Контракт API',
        title: 'Нарушение контракта API и ошибка десериализации JSON (несовместимый тип поля)',
        rootEvent: deserErr,
        firstErrorEvent: deserErr,
        precursorEvents: [partnerNotice, badPayload].filter(Boolean).sort(function (a, b) { return a.lineNumber - b.lineNumber; }),
        extraEvidence: [],
        confidence: 98,
        linkReason: 'после обновления API партнёра изменился тип поля в JSON-ответе (строка вместо целого числа)',
        recommendation: 'Обновить DTO/схему десериализации (поддержать дробные/строковые значения) и внедрить версионирование/контрактные тесты с партнёром.'
      };
    }

    // 11. Истёкший сертификат подписи токенов из-за отключённой авто-ротации (autoRotate=false)
    const certErr = errors.find(function (err) {
      return err.bestCauseRule && err.bestCauseRule.id === 'tls_cert_expired';
    });
    if (certErr) {
      const rotSkip = findLastBefore(annotated, certErr.lineNumber, function (e) {
        return e.event === 'rotation_skipped' || Boolean(e.fields && e.fields.autorotate === 'false');
      });
      const certLoad = findLastBefore(annotated, certErr.lineNumber, function (e) {
        return e.event === 'cert_loaded';
      });
      if (rotSkip || certLoad) {
        return {
          ruleId: 'tls_cert_expired',
          category: 'Безопасность / Сертификаты',
          title: 'Истёк срок действия сертификата подписи токенов' +
            (rotSkip ? ' (автообновление отключено: autoRotate=false)' : ''),
          rootEvent: certErr,
          firstErrorEvent: certErr,
          precursorEvents: [certLoad, rotSkip].filter(Boolean).sort(function (a, b) { return a.lineNumber - b.lineNumber; }),
          extraEvidence: [],
          confidence: 99,
          linkReason: rotSkip ? 'плановая ротация ключа была отключена флагом autoRotate=false, сертификат истёк' : 'истёк срок действия загруженного сертификата',
          recommendation: 'Обновить сертификат подписи токенов, включить autoRotate=true и добавить алерт за 14 дней до окончания срока действия.'
        };
      }
    }

    // 11b. Рассинхронизация ключа/секрета подписи или служебного ключа между сервисами после ротации
    const keyMismatchErr = annotated.find(function (ev) {
      if (ev.isDecoy) return false;
      if (!ev.isErrorLike && !ev.isWarningLike) return false;
      return ev.event === 'token_verify_failed' ||
        ev.event === 'token_validation_failed' ||
        ev.event === 'key_not_found' ||
        ev.event === 'credential_rejected' ||
        /unknownkeyid|signatureverificationexception|key_not_found|неизвестн\w+\s+ключ\s+подписи|ошибка\s+проверки\s+подписи|несовпадение\s+версии\s+секрета|версия\s+.*ключа\s+отозвана|невозможно\s+проверить\s+подпись/i.test(ev.fullText);
    });
    if (keyMismatchErr) {
      const keyRotEv = findLastBefore(annotated, keyMismatchErr.lineNumber, function (e) {
        if (!e.fields) return false;
        const hasNewKeyId = Boolean(e.fields.newkeyid && e.fields.oldkeyid !== e.fields.newkeyid);
        const hasNewKid = Boolean(e.fields.newkid && e.fields.oldkid !== e.fields.newkid);
        const isRotEvent = Boolean(e.event && /(?:secret_rotated|credential_rotated|key_rotated|key_activated)/i.test(e.event));
        const hasRotVersion = isRotEvent && Boolean(e.fields.secretversion || e.fields.newversion || e.fields.newkid || e.fields.newkeyid);
        return hasNewKeyId || hasNewKid || hasRotVersion;
      });
      if (keyRotEv) {
        const rf = keyRotEv.fields || {};
        const ef = keyMismatchErr.fields || {};
        const newVer = rf.newkeyid || rf.newkid || rf.newversion || rf.secretversion || '';
        const oldVer = rf.oldkeyid || rf.oldkid || rf.oldversion || '';
        const errMatchesNew = !newVer ||
          ef.tokensecretversion === newVer ||
          ef.requestedkid === newVer ||
          ef.kid === newVer ||
          keyMismatchErr.fullText.indexOf(newVer) !== -1;
        const errMatchesOld = Boolean(oldVer) && (
          ef.credentialversion === oldVer ||
          ef.localsecretversion === oldVer ||
          ef.cachedkid === oldVer ||
          keyMismatchErr.fullText.indexOf(oldVer) !== -1
        );
        if (errMatchesNew || errMatchesOld) {
          const refreshFailEv = annotated.find(function (e) {
            return e.lineNumber > keyRotEv.lineNumber && e.lineNumber < keyMismatchErr.lineNumber &&
              (e.event === 'secret_refresh_failed' || e.event === 'credential_revoked');
          });
          const jwksConfigEv = findLastBefore(annotated, keyRotEv.lineNumber, function (e) {
            return e.fields && (e.fields.newrefreshonunknownkid === 'false' || Number(e.fields.newrefreshintervalms) >= 3600000);
          });
          const verLabel = oldVer ? (oldVer + ' → ' + newVer) : newVer;
          const extraEv = [];
          if (refreshFailEv) {
            extraEv.push({ event: refreshFailEv, role: 'propagation', roleLabel: 'Сбой обновления секрета' });
          }
          return {
            ruleId: 'auth_key_rotation_mismatch',
            category: 'Аутентификация / Межсервисный контракт',
            title: 'Рассинхронизация ключей/секретов между сервисами после ротации (' + verLabel + ')',
            rootEvent: keyRotEv,
            firstErrorEvent: keyMismatchErr,
            precursorEvents: jwksConfigEv ? [jwksConfigEv] : [],
            extraEvidence: extraEv,
            confidence: 98,
            linkReason: 'после ротации на "' + newVer + '"' +
              (refreshFailEv ? ' (обновление секрета в потребителе завершилось отказом)' : '') +
              ' сервисы используют несовместимые версии ключа/секрета',
            recommendation: 'Настроить автоматическое обновление JWKS/секретов при неизвестном keyId/версии, обеспечить период перекрытия (overlap) старой и новой версий и проверить права доступа SecretLoader.'
          };
        }
      }
    }

    // 12. OutOfMemoryError: безлимитный кеш без TTL ИЛИ отравленное сообщение (poison pill)
    const oomErr = errors.find(function (err) {
      return err.bestCauseRule && err.bestCauseRule.id === 'oom_memory';
    });
    if (oomErr) {
      const unboundedCache = findLastBefore(annotated, oomErr.lineNumber, function (e) {
        return Boolean(e.fields && (e.fields.maxentries === 'unlimited' || e.fields.ttlsec === 'none'));
      });
      const gcWarn = findLastBefore(annotated, oomErr.lineNumber, function (e) {
        return e.event === 'gc_overhead' || /сборщик\s+мусора/i.test(e.fullText);
      });
      if (unboundedCache) {
        return {
          ruleId: 'oom_memory',
          category: 'Память / Утечка в кеше',
          title: 'Переполнение памяти (OutOfMemoryError) из-за безлимитного локального кеша без TTL',
          rootEvent: oomErr,
          firstErrorEvent: oomErr,
          precursorEvents: [unboundedCache, gcWarn].filter(Boolean).sort(function (a, b) { return a.lineNumber - b.lineNumber; }),
          extraEvidence: [],
          confidence: 99,
          linkReason: 'кеш без лимита записей (maxEntries=unlimited) и без TTL переполнил heap JVM',
          recommendation: 'Ограничить размер локального кеша (maxEntries + политика вытеснения LRU) и задать TTL для записей.'
        };
      }

      const poisonSupervisor = errors.find(function (e) {
        return e.lineNumber > oomErr.lineNumber && /poison\s+pill|отравленным\s+сообщением|worker_crashed/i.test(e.fullText);
      });
      const giantLoad = findLastBefore(annotated, oomErr.lineNumber, function (e) {
        return Boolean(hasSharedTrace(e, oomErr)) &&
          (e.event === 'image_loaded' || Boolean(e.fields && e.fields.buffermb));
      });
      if (poisonSupervisor || giantLoad) {
        const fileHint = findLastBefore(annotated, oomErr.lineNumber, function (e) {
          return Boolean(hasSharedTrace(e, oomErr) && e.fields && e.fields.file);
        });
        return {
          ruleId: 'oom_memory',
          category: 'Память / Poison Pill',
          title: 'Нехватка памяти (OutOfMemoryError) при обработке слишком крупного файла' +
            (fileHint ? ' (' + fileHint.fields.file + ')' : '') +
            (poisonSupervisor ? ' и блокировка очереди (poison pill)' : ''),
          rootEvent: oomErr,
          firstErrorEvent: oomErr,
          precursorEvents: [giantLoad].filter(Boolean),
          extraEvidence: poisonSupervisor ? [{ event: poisonSupervisor, role: 'final_impact', roleLabel: 'Итоговый сбой (Poison Pill)' }] : [],
          confidence: 98,
          linkReason: 'попытка выделить буфер больше свободной памяти JVM привела к аварийному возврату задачи в очередь (requeue)',
          recommendation: 'Валидировать разрешение/объём буфера до декодирования, использовать потоковую обработку и отправлять сбойные задачи в Dead Letter Queue (DLQ) вместо бесконечного requeue.'
        };
      }
    }

    // 13. Исчерпание файловых дескрипторов / сокетов (EMFILE)
    const emfileErr = errors.find(function (err) {
      return err.bestCauseRule && err.bestCauseRule.id === 'fd_exhausted';
    });
    if (emfileErr) {
      const fdWarn = findLastBefore(annotated, emfileErr.lineNumber, function (e) {
        return e.event === 'fd_usage_high' || (e.level === 'WARN' && /открытых\s+дескрипторов/i.test(e.fullText));
      });
      const batchEv = findLastBefore(annotated, emfileErr.lineNumber, function (e) {
        return e.event === 'batch_started';
      });
      return {
        ruleId: 'fd_exhausted',
        category: 'ОС / Дескрипторы и сокеты',
        title: 'Исчерпание лимита открытых файловых дескрипторов / сокетов (EMFILE: Too many open files)',
        rootEvent: emfileErr,
        firstErrorEvent: emfileErr,
        precursorEvents: [batchEv, fdWarn].filter(Boolean).sort(function (a, b) { return a.lineNumber - b.lineNumber; }),
        extraEvidence: [],
        confidence: 99,
        linkReason: 'количество открытых сокетов достигло лимита процесса (maxOpenFiles), новые соединения отклоняются',
        recommendation: 'Использовать единый HTTP-клиент с пулом соединений (keepAlive=true), закрывать сокеты и увеличить лимит ulimit -n.'
      };
    }

    // 14. Некорректное снижение лимитов пула / квоты в конфигурации (oldMaxConnections -> newMaxConnections, oldPoolSize -> newPoolSize, oldRateLimit -> newRateLimit)
    const limitChange = annotated.find(function (e) {
      if (!e.fields) return false;
      const pairs = [
        ['oldmaxconnections', 'newmaxconnections', 'maxConnections'],
        ['oldpoolsize', 'newpoolsize', 'poolSize'],
        ['oldratelimit', 'newratelimit', 'rateLimit'],
        ['oldlimit', 'newlimit', 'limit']
      ];
      for (let p = 0; p < pairs.length; p++) {
        const oldV = parseFloat(e.fields[pairs[p][0]]);
        const newV = parseFloat(e.fields[pairs[p][1]]);
        if (!Number.isNaN(newV) && !Number.isNaN(oldV) && newV < oldV * 0.5) return true;
      }
      return false;
    });
    if (limitChange) {
      const limErr = errors.find(function (err) {
        const sameSvc = !limitChange.service || !err.service || limitChange.service === err.service;
        return err.lineNumber > limitChange.lineNumber && sameSvc &&
          err.bestCauseRule && (err.bestCauseRule.id === 'db_pool_exhausted' || err.bestCauseRule.id === 'thread_pool_starvation' || err.bestCauseRule.id === 'rate_limit');
      });
      if (limErr) {
        const f = limitChange.fields;
        const paramLabel = f.newmaxconnections ? ('maxConnections: ' + f.oldmaxconnections + ' → ' + f.newmaxconnections)
          : f.newpoolsize ? ('poolSize: ' + f.oldpoolsize + ' → ' + f.newpoolsize)
          : f.newratelimit ? ('rateLimit: ' + f.oldratelimit + ' → ' + f.newratelimit)
          : ('limit: ' + f.oldlimit + ' → ' + f.newlimit);
        return {
          ruleId: 'config_bad_limit',
          category: 'Конфигурация / Лимиты и пулы',
          title: 'Ошибочное занижение лимита в конфигурации (' + paramLabel + ')',
          rootEvent: limitChange,
          firstErrorEvent: limErr,
          precursorEvents: [],
          extraEvidence: [],
          confidence: 99,
          linkReason: 'после снижения лимита (' + paramLabel + ') пул/квота мгновенно исчерпаны',
          recommendation: 'Вернуть рабочий лимит (' + paramLabel.split('→')[0].trim() + ') и добавить минимальные пороги валидации конфигурации перед применением.'
        };
      }
    }

    // 15. Устаревший DNS-кеш / IP после переключения (failover: oldIp -> newIp, клиент стучится в oldIp)
    const failoverIpEv = annotated.find(function (e) {
      return e.fields && e.fields.oldip && e.fields.newip && e.fields.oldip !== e.fields.newip;
    });
    if (failoverIpEv) {
      const oldIp = failoverIpEv.fields.oldip;
      const staleIpErr = errors.find(function (err) {
        return err.lineNumber > failoverIpEv.lineNumber &&
          ((err.fields && (err.fields.ip === oldIp || err.fields.host === oldIp)) || err.fullText.indexOf(oldIp) !== -1) &&
          err.bestCauseRule && (err.bestCauseRule.id === 'dns_network' || err.bestCauseRule.id === 'db_connection_failed' || err.bestCauseRule.id === 'readonly_mode');
      });
      if (staleIpErr) {
        return {
          ruleId: 'stale_dns_failover',
          category: 'Сеть / DNS-кеш и Failover',
          title: 'Подключение к устаревшему IP (' + oldIp + ') после failover на ' + failoverIpEv.fields.newip,
          rootEvent: failoverIpEv,
          firstErrorEvent: staleIpErr,
          precursorEvents: [],
          extraEvidence: [],
          confidence: 99,
          linkReason: 'клиент продолжил обращаться к старому адресу ' + oldIp + ' вместо нового узла ' + failoverIpEv.fields.newip,
          recommendation: 'Ограничить TTL DNS-кеша в JVM/HTTP-клиенте (networkaddress.cache.ttl=30) и сбрасывать пул соединений при failover.'
        };
      }
    }

    // 16. Cache Stampede (лавинообразный сброс кеша -> перегрузка БД / исчерпание пула)
    const dbOverloadErr = errors.find(function (err) {
      return err.bestCauseRule && (err.bestCauseRule.id === 'db_pool_exhausted' || err.bestCauseRule.id === 'db_slow_query_lock');
    });
    if (dbOverloadErr) {
      const cacheFlushEv = findLastBefore(annotated, dbOverloadErr.lineNumber, function (e) {
        const dt = timeDeltaSec(e, dbOverloadErr);
        if (dt !== null && dt > 60) return false;
        return e.event === 'cache_flushed' || e.event === 'cache_cleared' || e.event === 'hot_key_expired' ||
          /cache_flushed|cache_cleared|hot_key_expired|массов\w+\s+сброс\s+кеш|сброшен\s+кеш|cache_stampede/i.test(e.fullText);
      });
      if (cacheFlushEv) {
        return {
          ruleId: 'cache_stampede',
          category: 'Кэш / Cache Stampede (лавинообразная нагрузка)',
          title: 'Лавинообразный сброс кэша (Cache Stampede), перегрузивший базу данных',
          rootEvent: cacheFlushEv,
          firstErrorEvent: dbOverloadErr,
          precursorEvents: [],
          extraEvidence: [],
          confidence: 98,
          linkReason: 'после сброса/истечения горячего ключа в кэше параллельные запросы одновременно пошли в БД и исчерпали пул',
          recommendation: 'Добавить защиту от Cache Stampede (singleflight / distributed lock на пересчёт ключа, jitter для TTL и stale-while-revalidate).'
        };
      }
    }

    // 17. Межсервисная деградация задержки: медленный SQL / Full Table Scan / GC-пауза / скачок readLatencyMs в зависимом сервисе (даже на WARN) -> таймаут или перегрузка вызывающего сервиса
    const callerTimeoutErr = errors.find(function (err) {
      return (err.bestCauseRule && (err.bestCauseRule.id === 'upstream_timeout' || err.bestCauseRule.id === 'db_slow_query_lock')) ||
        err.event === 'query_timeout' || err.event === 'task_rejected';
    });
    if (callerTimeoutErr) {
      const slowDownstream = findLastBefore(annotated, callerTimeoutErr.lineNumber, function (e) {
        if (e.isDecoy || e.component === callerTimeoutErr.component) return false;
        const dt = timeDeltaSec(e, callerTimeoutErr);
        if (dt !== null && (dt < 0 || dt > 30)) return false;
        const f = e.fields || {};
        const latNow = parseFloat(f.readlatencyms || f.latencyms || '');
        const latPrev = parseFloat(f.previousreadlatencyms || f.previouslatencyms || '');
        const hasLatencySpike = !Number.isNaN(latNow) && latNow >= 1000 && (Number.isNaN(latPrev) || latNow >= latPrev * 5);
        const isLatencyCause =
          hasLatencySpike ||
          (e.bestCauseRule && (e.bestCauseRule.id === 'db_slow_query_lock' || e.bestCauseRule.id === 'gc_pause_freeze')) ||
          /full_table_scan|full\s+table\s+scan|seq\s+scan|gc_pause|stop[- ]the[- ]world|missing_index|задержк\w*\s+чтения/i.test(e.fullText);
        if (!isLatencyCause) return false;
        const shared = Boolean(hasSharedTrace(e, callerTimeoutErr));
        const depMatch = Boolean(callerTimeoutErr.fields && callerTimeoutErr.fields.dependency && e.service &&
          callerTimeoutErr.fields.dependency.toLowerCase() === e.service.toLowerCase());
        const mentioned = callerTimeoutErr.mentionedComponents && callerTimeoutErr.mentionedComponents.some(function (mc) {
          return mc.toLowerCase() === e.component.toLowerCase();
        });
        return shared || depMatch || mentioned || (e.service && callerTimeoutErr.service && e.service !== callerTimeoutErr.service);
      });
      if (slowDownstream) {
        const isGc = slowDownstream.bestCauseRule && slowDownstream.bestCauseRule.id === 'gc_pause_freeze';
        const sf = slowDownstream.fields || {};
        const spikeInfo = sf.readlatencyms
          ? ' (задержка чтения ' + (sf.previousreadlatencyms ? sf.previousreadlatencyms + ' → ' : '') + sf.readlatencyms + ' мс)'
          : '';
        return {
          ruleId: isGc ? 'gc_pause_freeze' : 'db_slow_query_lock',
          category: isGc ? 'Среда выполнения / Межсервисный каскад' : 'База данных / Межсервисный каскад задержек',
          title: isGc
            ? 'Длительная пауза сборки мусора (GC Pause) в «' + slowDownstream.component + '», вызвавшая каскадный таймаут'
            : (sf.readlatencyms
              ? 'Деградация задержки зависимого сервиса «' + slowDownstream.component + '»' + spikeInfo + ', перегрузившая пул и вызвавшая таймауты'
              : 'Медленный запрос (Full Table Scan / блокировка БД) в «' + slowDownstream.component + '», вызвавший таймаут у вызывающего сервиса'),
          rootEvent: slowDownstream,
          firstErrorEvent: callerTimeoutErr,
          precursorEvents: [],
          extraEvidence: [],
          confidence: 98,
          linkReason: 'деградация задержки в «' + slowDownstream.component + '»' + spikeInfo + ' превысила таймаут ожидания в «' + callerTimeoutErr.component + '»',
          recommendation: isGc
            ? 'Оптимизировать потребление памяти и настройки GC в «' + slowDownstream.component + '».'
            : 'Устранить причину деградации задержки в «' + slowDownstream.component + '» (индексы/сегменты/нагрузка) и настроить таймауты с circuit breaker.'
        };
      }
    }

    // 18. Включение фича-флага, вызвавшее программный сбой (flag_updated enabled=true -> runtime exception с этим флагом)
    const runtimeCrash = errors.find(function (err) {
      return err.bestCauseRule && err.bestCauseRule.id === 'code_runtime_exception';
    });
    if (runtimeCrash) {
      const flagEv = findLastBefore(annotated, runtimeCrash.lineNumber, function (e) {
        const isFlagEvent = e.event === 'flag_updated' || e.event === 'feature_flag_changed' || e.event === 'feature_enabled';
        if (!isFlagEvent || !e.fields) return false;
        const enabled = e.fields.enabled === 'true' || e.fields.newvalue === 'true' || e.fields.state === 'enabled';
        if (!enabled) return false;
        const flagName = e.fields.flag || e.fields.feature || e.fields.name;
        if (!flagName) return false;
        const errMentionsFlag = (runtimeCrash.fields && (runtimeCrash.fields.flag === flagName || runtimeCrash.fields.feature === flagName)) ||
          runtimeCrash.fullText.toLowerCase().indexOf(flagName.toLowerCase()) !== -1;
        return errMentionsFlag;
      });
      if (flagEv) {
        const fName = flagEv.fields.flag || flagEv.fields.feature || flagEv.fields.name;
        return {
          ruleId: 'feature_flag_regression',
          category: 'Релиз / Feature Flag',
          title: 'Активация фича-флага «' + fName + '» вызвала ошибку времени выполнения (' + (runtimeCrash.exceptionType || 'RuntimeException') + ')',
          rootEvent: flagEv,
          firstErrorEvent: runtimeCrash,
          precursorEvents: [],
          extraEvidence: [],
          confidence: 99,
          linkReason: 'после включения флага «' + fName + '» новый код в «' + runtimeCrash.component + '» начал падать с исключением',
          recommendation: 'Немедленно отключить фича-флаг «' + fName + '» (kill-switch) и исправить дефект в обработчике «' + runtimeCrash.component + '».'
        };
      }
    }

    // 19. Ошибочное обновление таблицы / источника данных в конфигурации (oldTable -> newTable -> правило/данные не найдены -> 5xx)
    const tableChange = annotated.find(function (e) {
      return e.fields && e.fields.newtable && e.fields.oldtable !== e.fields.newtable;
    });
    if (tableChange) {
      const newTbl = tableChange.fields.newtable;
      const oldTbl = tableChange.fields.oldtable;
      const tblFail = annotated.find(function (e) {
        if (e.lineNumber <= tableChange.lineNumber || e.isDecoy) return false;
        if (!e.isWarningLike && !e.isErrorLike) return false;
        return (e.fields && e.fields.table === newTbl) || e.fullText.indexOf(newTbl) !== -1;
      });
      if (tblFail) {
        const hasDownstreamErr = tblFail.isErrorLike || errors.some(function (err) {
          return err.lineNumber > tblFail.lineNumber && Boolean(hasSharedTrace(tblFail, err));
        });
        if (hasDownstreamErr) {
          return {
            ruleId: 'config_bad_table',
            category: 'Конфигурация / Данные',
            title: 'Ошибочное переключение таблицы/справочника в конфигурации (' + (oldTbl ? oldTbl + ' → ' : '') + newTbl + ')',
            rootEvent: tableChange,
            firstErrorEvent: tblFail,
            precursorEvents: [],
            extraEvidence: [],
            confidence: 98,
            linkReason: 'в новой таблице "' + newTbl + '" отсутствуют необходимые данные/правила, что вызвало каскад ошибок',
            recommendation: 'Вернуть таблицу "' + (oldTbl || 'рабочую версию') + '" и проверять полноту данных справочника перед переключением конфигурации.'
          };
        }
      }
    }

    // 20. Отзыв прав/scope в политике доступа (policy_applied: oldScopes -> newScopes -> scope_denied 403 -> 5xx)
    const policyChange = annotated.find(function (e) {
      return e.fields && e.fields.oldscopes && e.fields.newscopes && e.fields.oldscopes !== e.fields.newscopes;
    });
    if (policyChange) {
      const oldList = String(policyChange.fields.oldscopes).split(',').map(function (s) { return s.trim(); }).filter(Boolean);
      const newSet = new Set(String(policyChange.fields.newscopes).split(',').map(function (s) { return s.trim(); }).filter(Boolean));
      const removedScopes = oldList.filter(function (s) { return !newSet.has(s); });
      if (removedScopes.length > 0) {
        const deniedEv = annotated.find(function (e) {
          if (e.lineNumber <= policyChange.lineNumber || e.isDecoy) return false;
          if (!e.isWarningLike && !e.isErrorLike) return false;
          const matchesScope = e.fields && e.fields.scope && removedScopes.indexOf(e.fields.scope) !== -1;
          const matchesRole = !policyChange.fields.role || !e.fields.role || e.fields.role === policyChange.fields.role;
          return matchesRole && (matchesScope || e.event === 'scope_denied' || e.httpStatus === 403);
        });
        if (deniedEv) {
          const hasDownstreamErr = deniedEv.isErrorLike || errors.some(function (err) {
            return err.lineNumber > deniedEv.lineNumber && Boolean(hasSharedTrace(deniedEv, err));
          });
          if (hasDownstreamErr) {
            const removedStr = removedScopes.join(', ');
            return {
              ruleId: 'policy_scope_removed',
              category: 'Доступ / Политики безопасности',
              title: 'Из политики роли удалено обязательное право «' + removedStr + '»' +
                (policyChange.fields.role ? ' (роль: ' + policyChange.fields.role + ')' : ''),
              rootEvent: policyChange,
              firstErrorEvent: deniedEv,
              precursorEvents: [],
              extraEvidence: [],
              confidence: 99,
              linkReason: 'после удаления права "' + removedStr + '" запросы получают отказ 403 (scope_denied) и завершаются сбоем',
              recommendation: 'Вернуть право "' + removedStr + '" в политику роли' +
                (policyChange.fields.role ? ' «' + policyChange.fields.role + '»' : '') +
                ' и добавить проверку критичных разрешений перед выкаткой политик.'
            };
          }
        }
      }
    }

    // 21. Отключение защитного параметра в конфигурации (oldValue=true -> newValue=false, например dedupEnabled) -> нарушение целостности/дубли
    const guardDisabled = annotated.find(function (e) {
      return e.fields && e.fields.oldvalue === 'true' && e.fields.newvalue === 'false' &&
        Boolean(e.fields.setting || e.event === 'config_applied');
    });
    if (guardDisabled) {
      const integrityErr = errors.find(function (err) {
        if (err.lineNumber <= guardDisabled.lineNumber) return false;
        if (guardDisabled.service && err.service && guardDisabled.service !== err.service) return false;
        return /mismatch|duplicate|integrity|не\s+соответствует|дубл/i.test(err.fullText);
      });
      if (integrityErr) {
        const settingName = (guardDisabled.fields && guardDisabled.fields.setting) || 'защитный флаг';
        const redeliveryWarn = annotated.find(function (e) {
          return e.lineNumber > guardDisabled.lineNumber && e.lineNumber < integrityErr.lineNumber &&
            !e.isDecoy && e.isWarningLike &&
            (e.event === 'ack_timeout' || Boolean(hasSharedTrace(e, integrityErr)));
        });
        return {
          ruleId: 'config_guard_disabled',
          category: 'Конфигурация / Целостность данных',
          title: 'Отключение защитного параметра «' + settingName + '» (true → false) привело к нарушению целостности данных',
          rootEvent: guardDisabled,
          firstErrorEvent: redeliveryWarn || integrityErr,
          precursorEvents: [],
          extraEvidence: redeliveryWarn ? [{ event: integrityErr, role: 'final_impact', roleLabel: 'Итоговый сбой (расхождение данных)' }] : [],
          confidence: 98,
          linkReason: 'после отключения "' + settingName + '" повторная доставка события привела к двойной обработке и расхождению данных',
          recommendation: 'Вернуть ' + settingName + '=true, восстановить корректное состояние данных и запретить отключение идемпотентности в production.'
        };
      }
    }

    // 22. Изменение прав доступа каталога/файла (oldMode -> newMode) -> Permission denied / EACCES по этому пути
    const chmodEv = annotated.find(function (e) {
      return e.fields && e.fields.oldmode && e.fields.newmode && e.fields.oldmode !== e.fields.newmode && e.fields.path;
    });
    if (chmodEv) {
      const dirPath = String(chmodEv.fields.path);
      const eaccesErr = errors.find(function (err) {
        if (err.lineNumber <= chmodEv.lineNumber) return false;
        const isPermErr = (err.fields && /eacces/i.test(String(err.fields.code || ''))) ||
          /permission\s+denied|\beacces\b|отказано\s+в\s+доступе/i.test(err.fullText);
        if (!isPermErr) return false;
        return (err.fields && err.fields.path && String(err.fields.path).indexOf(dirPath) === 0) ||
          err.fullText.indexOf(dirPath) !== -1;
      });
      if (eaccesErr) {
        return {
          ruleId: 'fs_permissions_changed',
          category: 'Файловая система / Права доступа',
          title: 'Изменение прав доступа каталога «' + dirPath + '» (' + chmodEv.fields.oldmode + ' → ' + chmodEv.fields.newmode + ') заблокировало запись (EACCES)',
          rootEvent: chmodEv,
          firstErrorEvent: eaccesErr,
          precursorEvents: [],
          extraEvidence: [],
          confidence: 99,
          linkReason: 'после смены прав каталога на ' + chmodEv.fields.newmode + ' сервис потерял право записи (Permission denied / EACCES)',
          recommendation: 'Восстановить права доступа ' + chmodEv.fields.oldmode + ' для каталога «' + dirPath + '» и проверить правила фонового агента обслуживания.'
        };
      }
    }

    // 23. Блокировка публикаций брокером сообщений по порогу памяти (memory_alarm / publisher_blocked -> publish_timeout -> 503)
    const brokerBlockedEv = annotated.find(function (e) {
      if (e.isDecoy) return false;
      return e.event === 'publisher_blocked' ||
        (e.fields && e.fields.reason === 'memory_alarm') ||
        /приём\s+публикаций\s+приостановлен|memory_alarm/i.test(e.fullText);
    });
    if (brokerBlockedEv) {
      const pubTimeoutErr = errors.find(function (err) {
        return err.lineNumber > brokerBlockedEv.lineNumber &&
          (err.event === 'publish_timeout' || /подтверждение\s+публикации\s+не\s+получено|broker|очеред/i.test(err.fullText));
      });
      if (pubTimeoutErr) {
        const memOverEv = findLastBefore(annotated, brokerBlockedEv.lineNumber, function (e) {
          if (!e.fields || !e.fields.usedbytes || !e.fields.limitbytes) return false;
          return Number(e.fields.usedbytes) > Number(e.fields.limitbytes);
        });
        return {
          ruleId: 'broker_memory_alarm',
          category: 'Брокер сообщений / Память',
          title: 'Превышение лимита памяти брокера сообщений (memory_alarm) и блокировка публикаций',
          rootEvent: brokerBlockedEv,
          firstErrorEvent: pubTimeoutErr,
          precursorEvents: memOverEv ? [memOverEv] : [],
          extraEvidence: [],
          confidence: 99,
          linkReason: 'брокер приостановил приём публикаций из-за memory_alarm, что вызвало таймауты у издателей',
          recommendation: 'Увеличить лимит памяти брокера или число консьюмеров для разбора накопленной очереди и настроить алерты по глубине очереди и памяти.'
        };
      }
    }

    // 24. Зависшая фоновая транзакция (idle in transaction) удерживает блокировку -> lock_timeout (sqlState=55P03)
    const lockTimeoutErr = errors.find(function (err) {
      return err.event === 'lock_timeout' ||
        (err.fields && (err.fields.sqlstate === '55P03' || Boolean(err.fields.blockingtx)));
    });
    if (lockTimeoutErr && lockTimeoutErr.fields && lockTimeoutErr.fields.blockingtx) {
      const bTx = lockTimeoutErr.fields.blockingtx;
      const idleTxEv = findLastBefore(annotated, lockTimeoutErr.lineNumber, function (e) {
        return e.fields && e.fields.txid === bTx &&
          (e.fields.state === 'idle in transaction' || /idle\s+in\s+transaction|открыта\s+без\s+активного\s+запроса/i.test(e.fullText));
      });
      const txStartEv = findLastBefore(annotated, lockTimeoutErr.lineNumber, function (e) {
        return e.fields && e.fields.txid === bTx && e.event === 'transaction_started';
      });
      const lockAcqEv = findLastBefore(annotated, lockTimeoutErr.lineNumber, function (e) {
        return e.fields && e.fields.txid === bTx && e.event === 'lock_acquired';
      });
      const rootTxEv = idleTxEv || lockAcqEv || txStartEv;
      if (rootTxEv) {
        const ownerName = (txStartEv && txStartEv.fields && txStartEv.fields.owner) || '';
        const resName = (lockTimeoutErr.fields && lockTimeoutErr.fields.resource) || (lockAcqEv && lockAcqEv.fields && lockAcqEv.fields.resource) || '';
        const precs = [];
        if (txStartEv && txStartEv.lineNumber < rootTxEv.lineNumber) precs.push(txStartEv);
        if (lockAcqEv && lockAcqEv.lineNumber < rootTxEv.lineNumber) precs.push(lockAcqEv);
        return {
          ruleId: 'db_lock_timeout_idle_tx',
          category: 'База данных / Блокировка транзакцией',
          title: 'Зависшая транзакция ' + bTx + (ownerName ? ' (' + ownerName + ')' : '') + ' удерживала блокировку' + (resName ? ' ' + resName : '') + ' (idle in transaction)',
          rootEvent: rootTxEv,
          overrideComponent: ownerName ? (ownerName + ' / ' + rootTxEv.component) : rootTxEv.component,
          firstErrorEvent: lockTimeoutErr,
          precursorEvents: precs,
          extraEvidence: [],
          confidence: 98,
          linkReason: 'незавершённая транзакция ' + bTx + ' удерживала эксклюзивную блокировку до срабатывания lock_timeout (55P03)',
          recommendation: 'Ограничить длительность транзакций (idle_in_transaction_session_timeout) и не удерживать DB-транзакции во время внешней обработки в ' + (ownerName || 'фоновом задании') + '.'
        };
      }
    }

    return null;
  }

  /**
   * Строит направленный граф причинности за O(N * W) вместо квадратичного O(N^2),
   * используя индекс по traceId для дальних связей и окно W=120 аномалий для локальных связей.
   */
  function buildCausalGraph(anomalies) {
    const outgoing = {};
    const incoming = {};
    const byTrace = new Map();

    for (let i = 0; i < anomalies.length; i++) {
      const anomaly = anomalies[i];
      outgoing[anomaly.lineNumber] = [];
      incoming[anomaly.lineNumber] = [];
      for (const id of anomaly.traceIds) {
        if (!byTrace.has(id)) byTrace.set(id, []);
        byTrace.get(id).push(i);
      }
    }

    const MAX_WINDOW = 60;
    const MAX_DISTANT_TRACE_PEERS = 8;
    const MAX_OUTGOING_EDGES = 12;
    const traceCursors = new Map();

    function tryConnect(i, j) {
      const a = anomalies[i];
      const b = anomalies[j];
      if (a.isPureSymptom && b.isPureSymptom && a.component === b.component) return;

      const dt = timeDeltaSec(a, b);
      const lineGap = b.lineNumber - a.lineNumber;

      const sharedTrace = hasSharedTrace(a, b);
      const explicitMention =
        a.component !== 'unknown' &&
        b.mentionedComponents &&
        b.mentionedComponents.some(function (mc) {
          return mc.toLowerCase() === a.component.toLowerCase();
        });

      if (dt !== null && dt < -1) return;
      if (dt !== null && dt > 900 && !sharedTrace) return;

      let weight = 0;
      const reasons = [];

      const sameComp = a.component !== 'unknown' && a.component.toLowerCase() === b.component.toLowerCase();

      // Фоновые самовосстановившиеся/необязательные ловушки не могут образовывать каскадные рёбра к другим компонентам
      if ((a.isDecoy || b.isDecoy) && !sameComp) return;

      if (explicitMention && (dt === null || dt <= 300) && lineGap <= 80) {
        weight += 36;
        reasons.push('явное упоминание компонента «' + a.component + '»');
      }

      if (sharedTrace && (dt === null || dt <= 300)) {
        weight += 36;
        reasons.push('общий ID запроса/задачи (' + sharedTrace + ')');
      }

      if (sameComp && (a.isPrecursor || a.isWarningLike) && b.isErrorLike && (dt === null ? lineGap <= 30 : dt <= 180)) {
        weight += 32;
        reasons.push('эскалация проблемы внутри «' + a.component + '»');
      }

      const sameService = a.service && b.service && a.service.toLowerCase() === b.service.toLowerCase();
      const aCat = a.bestCauseRule ? a.bestCauseRule.id : (a.bestPrecursorRule ? a.bestPrecursorRule.id : null);
      if (!explicitMention && aCat && !sameComp && (dt === null ? lineGap <= 35 : dt <= 180) && lineGap <= 90) {
        const catHints = {
          db_pool_exhausted: /(?:db|database|sql|postgres|mysql|query|transaction|бд|подключ|отч[её]т)/i,
          db_connection_failed: /(?:db|database|sql|postgres|mysql|query|transaction|бд|баз)/i,
          db_deadlock: /(?:db|sql|lock|deadlock|transaction|бд|блокировк|транзакц)/i,
          db_slow_query_lock: /(?:db|sql|query|timeout|504|502|503|upstream|бд|таймаут|ожидан)/i,
          gc_pause_freeze: /(?:timeout|504|502|503|upstream|latency|таймаут|ожидан)/i,
          db_deadlock_schema: /(?:db|database|sql|query|transaction|table|бд|транзакц|пользовател)/i,
          db_integer_overflow: /(?:db|sql|transaction|billing|финанс|операц)/i,
          readonly_mode: /(?:write|insert|update|save|db|replica|file|запис|сохран)/i,
          cache_failure: /(?:redis|cache|session|кэш|кеш|сесси)/i,
          disk_full: /(?:disk|write|flush|file|log|wal|storage|диск|запис|файл|документ|507)/i,
          disk_inodes_exhausted: /(?:inode|disk|file|spool|чек|файл|enospc)/i,
          fd_exhausted: /(?:socket|open\s+files|emfile|tcp|sms|notify|дескриптор|соединен)/i,
          oom_memory: /(?:memory|heap|oom|worker|queue|cache|памят|очеред|скидк)/i,
          clock_skew: /(?:jwt|token|auth|login|токен|авториз|сесси)/i,
          config_missing: /(?:config|secret|key|auth|jwt|token|init|startup|конфиг|ключ|токен|авториз)/i,
          tls_cert_expired: /(?:tls|ssl|https|handshake|cert|token|login|session|сертификат|токен|сесси)/i,
          auth_credentials: /(?:auth|token|jwt|401|403|unauthorized|forbidden|авториз|токен|доступ)/i,
          queue_broker: /(?:kafka|rabbit|queue|broker|event|publish|worker|очеред|брокер|событ)/i,
          data_serialization: /(?:decode|deserializ|schema|dead_letter|dlq|504|502|500|маршрут|очеред|необработан)/i,
          dns_network: /(?:timeout|unreachable|connect|upstream|network|host|заявк|связ|таймаут|соединен)/i
        };
        if (catHints[aCat] && catHints[aCat].test(b.fullText)) {
          weight += sameService ? 30 : 26;
          reasons.push('общий затронутый ресурс (' + (a.bestCauseRule ? a.bestCauseRule.category : a.bestPrecursorRule.category) + ')');
        }
      }

      const aIsIsolatedWarn = !a.isErrorLike && a.traceIds.length > 0 && b.traceIds.length > 0 && !sharedTrace && !explicitMention;
      const hasDisjointRequestIds = a.traceIds.length > 0 && b.traceIds.length > 0 && !sharedTrace;
      const SHARED_RESOURCE_RULES = {
        disk_full: true,
        disk_inodes_exhausted: true,
        readonly_mode: true,
        oom_memory: true,
        fd_exhausted: true,
        db_pool_exhausted: true,
        db_connection_failed: true,
        db_slow_query_lock: true,
        gc_pause_freeze: true,
        db_deadlock_schema: true,
        db_integer_overflow: true,
        tls_cert_expired: true,
        clock_skew: true,
        retry_storm: true,
        thread_pool_starvation: true,
        race_condition_integrity: true,
        config_missing: true,
        port_in_use: true,
        cache_failure: true,
        queue_broker: true
      };
      const canCrossRequestsByTime = !hasDisjointRequestIds || Boolean(aCat && SHARED_RESOURCE_RULES[aCat]);

      if (!aIsIsolatedWarn && canCrossRequestsByTime && !sameComp &&
          (a.bestCauseRule || (a.isErrorLike && !a.isPureSymptom)) && (b.isPureSymptom || b.isErrorLike)) {
        const closeInTime = dt !== null ? (dt >= 0 && dt <= 10 && lineGap <= 30) : (lineGap <= 15);
        if (closeInTime) {
          weight += b.isPureSymptom ? 22 : 12;
          reasons.push(dt !== null ? ('каскад через +' + dt.toFixed(1) + 'с') : 'последовательный каскад ошибок');
        }
      }

      if (weight >= 18) {
        outgoing[a.lineNumber].push({
          fromLine: a.lineNumber,
          toLine: b.lineNumber,
          toComponent: b.component,
          weight: weight,
          reason: reasons.join('; ')
        });
      }
    }

    for (let i = 0; i < anomalies.length; i++) {
      const limit = Math.min(anomalies.length, i + 1 + MAX_WINDOW);
      for (let j = i + 1; j < limit; j++) {
        tryConnect(i, j);
      }
      const distantPeers = new Set();
      for (const id of anomalies[i].traceIds) {
        const peers = byTrace.get(id);
        let cursor = traceCursors.get(id) || 0;
        while (cursor < peers.length && peers[cursor] < limit) cursor++;
        traceCursors.set(id, cursor);
        for (let p = cursor; p < Math.min(peers.length, cursor + MAX_DISTANT_TRACE_PEERS); p++) {
          distantPeers.add(peers[p]);
        }
      }
      for (const peer of distantPeers) tryConnect(i, peer);

      const line = anomalies[i].lineNumber;
      const candidates = outgoing[line];
      if (candidates.length > MAX_OUTGOING_EDGES) {
        candidates.sort(function (a, b) { return b.weight - a.weight || a.toLine - b.toLine; });
        const components = new Set();
        const selected = new Set();
        // Сначала оставляем сильнейшую связь с каждым разным компонентом.
        for (const edge of candidates) {
          if (components.has(edge.toComponent)) continue;
          components.add(edge.toComponent);
          selected.add(edge);
          if (selected.size === MAX_OUTGOING_EDGES) break;
        }
        for (const edge of candidates) {
          if (selected.size === MAX_OUTGOING_EDGES) break;
          selected.add(edge);
        }
        outgoing[line] = Array.from(selected);
      }
      for (const edge of outgoing[line]) incoming[edge.toLine].push(edge);
    }

    return { outgoing: outgoing, incoming: incoming };
  }

  function computeReachability(startLine, outgoing, anomalyByLine) {
    const visited = new Set([startLine]);
    const queue = [startLine];
    const components = new Set();
    let errorCount = 0;

    // Баллы перестают расти после 36. Для оценки уверенности достаточно двух компонентов.
    const MAX_VISITED = 250;
    for (let head = 0; head < queue.length && visited.size < MAX_VISITED; head++) {
      const outs = outgoing[queue[head]];
      for (let i = 0; i < outs.length && visited.size < MAX_VISITED; i++) {
        const nextLine = outs[i].toLine;
        if (visited.has(nextLine)) continue;
        visited.add(nextLine);
        queue.push(nextLine);

        const event = anomalyByLine[nextLine];
        if (event.isErrorLike) errorCount++;
        if (event.component !== 'unknown') components.add(event.component);
        if (components.size >= 2 && errorCount > 0 && errorCount * 9 + components.size * 8 >= 36) {
          return { errorCount: errorCount, componentCount: components.size };
        }
      }
    }

    return { errorCount: errorCount, componentCount: components.size };
  }

  function scoreCandidates(anomalies, graph, anomalyByLine, allAnnotated) {
    const hardErrors = anomalies.filter(function (a) { return a.isErrorLike; });
    const activeHardErrors = hardErrors.filter(function (a) { return !a.isDecoy; });
    const onsetError = findMainIncidentOnset(
      activeHardErrors.length > 0 ? activeHardErrors : hardErrors,
      allAnnotated
    ) || anomalies[0];

    return anomalies.map(function (a) {
      const reach = computeReachability(a.lineNumber, graph.outgoing, anomalyByLine);
      const strongIn = (graph.incoming[a.lineNumber] || []).filter(function (e) {
        const src = anomalyByLine[e.fromLine];
        const isSameCompPrecursor =
          src && src.component === a.component && (src.isPrecursor || src.isWarningLike) && !src.bestCauseRule && a.isErrorLike;
        return e.weight >= 24 && !isSameCompPrecursor;
      });

      const breakdown = {
        originPattern: 0,
        downstreamImpact: 0,
        severity: 0,
        chronology: 0,
        symptomPenalty: 0,
        incomingPenalty: 0
      };

      const escalatesInSameComp = !a.isErrorLike && (graph.outgoing[a.lineNumber] || []).some(function (e) {
        const dst = anomalyByLine[e.toLine];
        return dst && dst.component === a.component && dst.isErrorLike;
      });

      const isUnlinkedWarn = !a.isErrorLike && hardErrors.length > 0 && reach.errorCount === 0;

      // Штраф за ранний одиночный самовосстановившийся сбой задолго до основного каскада
      const dtToOnset = onsetError ? timeDeltaSec(onsetError, a) : null;
      const isIsolatedPreOnsetBlip =
        a.isDecoy ||
        (onsetError &&
          a.lineNumber < onsetError.lineNumber &&
          reach.errorCount === 0 &&
          (dtToOnset !== null ? dtToOnset < -30 : (onsetError.lineNumber - a.lineNumber > 12)));

      if (a.bestCauseRule) {
        breakdown.originPattern = (isUnlinkedWarn || isIsolatedPreOnsetBlip)
          ? Math.round(a.bestCauseRule.originWeight * 0.3)
          : a.bestCauseRule.originWeight;
      } else if (a.bestPrecursorRule) {
        breakdown.originPattern = (escalatesInSameComp || isUnlinkedWarn)
          ? Math.round(a.bestPrecursorRule.originWeight * 0.2)
          : Math.round(a.bestPrecursorRule.originWeight * 0.5);
      } else if (a.isErrorLike && !a.isPureSymptom) {
        breakdown.originPattern = 18;
      }

      breakdown.downstreamImpact = Math.min(36, reach.errorCount * 9 + reach.componentCount * 8);

      if (a.level === 'FATAL') breakdown.severity = 16;
      else if (a.level === 'ERROR') breakdown.severity = 14;
      else if (a.level === 'WARN') breakdown.severity = isUnlinkedWarn ? -12 : 4;
      else if (a.isErrorLike) breakdown.severity = 10;
      else breakdown.severity = 2;

      if (onsetError && !isUnlinkedWarn && !isIsolatedPreOnsetBlip) {
        const nearOnset = dtToOnset !== null
          ? (dtToOnset >= -120 && dtToOnset <= 15)
          : (a.lineNumber >= onsetError.lineNumber - 10 && a.lineNumber <= onsetError.lineNumber + 6);
        if (nearOnset) {
          breakdown.chronology = a.lineNumber <= onsetError.lineNumber ? 10 : 5;
        }
      }

      if (a.isDecoy) {
        breakdown.symptomPenalty = -55;
      } else if (a.isPureSymptom) {
        breakdown.symptomPenalty = -30;
      } else if (a.symptomLabels.length > 0 && a.bestCauseRule) {
        breakdown.symptomPenalty = -6;
      }

      if (strongIn.length > 0) {
        breakdown.incomingPenalty = -Math.min(28, strongIn.length * 14);
      }

      const total =
        breakdown.originPattern +
        breakdown.downstreamImpact +
        breakdown.severity +
        breakdown.chronology +
        breakdown.symptomPenalty +
        breakdown.incomingPenalty;

      return {
        event: a,
        score: total,
        reach: reach,
        strongInCount: strongIn.length,
        breakdown: breakdown
      };
    }).sort(function (x, y) {
      if (y.score !== x.score) return y.score - x.score;
      return x.event.lineNumber - y.event.lineNumber;
    });
  }

  function buildCleanCausalChain(primary, firstErrorEvent, structural, graph, anomalyByLine, allAnnotated) {
    const chain = [];
    const usedLines = new Set();

    function pushStep(role, roleLabel, ev, linkReason) {
      if (!ev || usedLines.has(ev.lineNumber)) return;
      // Гарантия строгой хронологической монотонности номеров строк в цепочке
      if (chain.length > 0 && ev.lineNumber < chain[chain.length - 1].event.lineNumber) return;
      usedLines.add(ev.lineNumber);
      chain.push({
        role: role,
        roleLabel: roleLabel,
        event: ev,
        linkReason: linkReason
      });
    }

    // 1. Предвестники (строго ДО строки первопричины)
    if (structural && structural.precursorEvents && structural.precursorEvents.length > 0) {
      structural.precursorEvents
        .filter(function (pre) { return pre && pre.lineNumber < primary.lineNumber; })
        .sort(function (a, b) { return a.lineNumber - b.lineNumber; })
        .slice(0, 2)
        .forEach(function (pre) {
          pushStep('precursor', 'Предвестник', pre, 'Предпосылка / ранний признак перед сбоем');
        });
    } else {
      const precursors = (graph.incoming[primary.lineNumber] || [])
        .map(function (e) { return { edge: e, event: anomalyByLine[e.fromLine] }; })
        .filter(function (item) {
          return item.event && item.event.lineNumber < primary.lineNumber &&
            (item.event.isPrecursor || item.event.isWarningLike) && !item.event.isErrorLike;
        })
        .sort(function (a, b) { return a.event.lineNumber - b.event.lineNumber; });

      if (precursors.length > 0) {
        pushStep('precursor', 'Предвестник', precursors[0].event, 'Ранний признак деградации перед сбоем');
      }
    }

    // 2. Первопричина
    pushStep(
      'root_cause',
      'Первопричина',
      primary,
      chain.length > 0
        ? ('Исходный триггер сбоя в «' + primary.component + '»')
        : 'Исходная точка возникновения сбоя'
    );

    // 3. Первая ошибка (если триггером была более ранняя строка INFO/WARN)
    const anchorErr = firstErrorEvent || primary;
    if (anchorErr.lineNumber > primary.lineNumber) {
      pushStep(
        'propagation',
        'Первая ошибка',
        anchorErr,
        (structural && structural.linkReason) || 'Прямое последствие исходной проблемы'
      );
    }

    // 4. Последствия по всем корреляционным ID инцидента (traceId / jobId / messageId / orderId транзитивно между сервисами)
    const corrSet = new Set();
    if (anchorErr.traceIds) {
      anchorErr.traceIds.forEach(function (t) { corrSet.add(t); });
    }
    if (primary.traceIds) {
      primary.traceIds.forEach(function (t) { corrSet.add(t); });
    }

    let downstream = [];

    if (corrSet.size > 0) {
      for (let i = 0; i < allAnnotated.length; i++) {
        const e = allAnnotated[i];
        if (usedLines.has(e.lineNumber) || e.lineNumber <= anchorErr.lineNumber || e.isDecoy) continue;
        const dt = timeDeltaSec(anchorErr, e);
        if (dt !== null && (dt < -1 || dt > 120)) continue;
        const isChainAnomaly = e.isErrorLike || (e.isWarningLike && e.symptomLabels && e.symptomLabels.length > 0);
        if (!isChainAnomaly) continue;
        if (e.traceIds && e.traceIds.some(function (t) { return corrSet.has(t); })) {
          downstream.push(e);
          e.traceIds.forEach(function (t) { corrSet.add(t); });
        }
      }
    }

    if (downstream.length === 0) {
      for (const edge of graph.outgoing[anchorErr.lineNumber] || []) {
        const e = anomalyByLine[edge.toLine];
        if (usedLines.has(e.lineNumber) || !e.isErrorLike || e.isDecoy) continue;
        const hasDifferentIds = anchorErr.traceIds.length > 0 && e.traceIds.length > 0;
        // Для разных запросов одного сходства по времени недостаточно.
        if (hasDifferentIds && !hasSharedTrace(anchorErr, e) && edge.weight < 36) continue;
        const dt = timeDeltaSec(anchorErr, e);
        if (dt === null ? e.lineNumber - anchorErr.lineNumber <= 30 : dt >= -1 && dt <= 120) {
          downstream.push(e);
        }
      }
    }

    if (structural && structural.extraEvidence) {
      structural.extraEvidence.forEach(function (ex) {
        if (ex.role === 'final_impact' && ex.event.lineNumber > anchorErr.lineNumber &&
            !usedLines.has(ex.event.lineNumber) &&
            !downstream.some(function (d) { return d.lineNumber === ex.event.lineNumber; })) {
          downstream.push(ex.event);
        }
      });
    }

    downstream.sort(function (a, b) { return a.lineNumber - b.lineNumber; });

    const seenComp = Object.create(null);
    const filteredDownstream = [];
    for (let i = 0; i < downstream.length; i++) {
      const ev = downstream[i];
      if (usedLines.has(ev.lineNumber)) continue;
      const ck = ev.component.toLowerCase();
      if (seenComp[ck] && i !== downstream.length - 1) continue;
      seenComp[ck] = true;
      filteredDownstream.push(ev);
      if (filteredDownstream.length >= 5) break;
    }

    for (let i = 0; i < filteredDownstream.length; i++) {
      const ev = filteredDownstream[i];
      const isFinal = i === filteredDownstream.length - 1;
      const prevNode = chain[chain.length - 1].event;
      const shared = hasSharedTrace(prevNode, ev);
      const inEdges = (graph.incoming[ev.lineNumber] || []).filter(function (e) {
        return usedLines.has(e.fromLine) && e.fromLine < ev.lineNumber;
      }).sort(function (a, b) { return b.weight - a.weight; });

      let reason = 'Каскадное последствие исходного сбоя';
      if (inEdges.length > 0) reason = inEdges[0].reason;
      else if (shared) reason = 'общий ID запроса (' + shared + ')';
      else if (ev.fields && ev.fields.dependency) reason = 'зависимость от «' + ev.fields.dependency + '»';

      pushStep(
        isFinal ? 'final_impact' : 'propagation',
        isFinal ? 'Итоговый сбой' : 'Распространение',
        ev,
        reason
      );
    }

    return chain.map(function (node, idx) {
      return {
        step: idx + 1,
        role: node.role,
        roleLabel: node.roleLabel,
        component: node.event.component,
        lineNumber: node.event.lineNumber,
        timestamp: node.event.timestampStr,
        level: node.event.level,
        message: node.event.message,
        raw: node.event.raw,
        linkReason: node.linkReason,
        symptomLabels: node.event.symptomLabels
      };
    });
  }

  function composeCausalExplanation(rootTitle, rootComp, chain, structural, failingTraceIds, decoyErrors) {
    const rootNode = chain.find(function (c) { return c.role === 'root_cause'; }) || chain[0];
    const precursorNodes = chain.filter(function (c) { return c.role === 'precursor'; });
    const downstreamNodes = chain.filter(function (c) {
      return c.role === 'propagation' || c.role === 'final_impact';
    });

    const parts = [];

    if (precursorNodes.length > 0) {
      const preText = precursorNodes.map(function (p) {
        return 'строка #' + p.lineNumber + ' («' + p.component + '»)';
      }).join(', ');
      parts.push('Предпосылкой инцидента стали записи: ' + preText + '.');
    }

    parts.push(
      'Первопричина зафиксирована в компоненте «' + rootComp + '» (строка #' + rootNode.lineNumber + '): ' +
      rootTitle + ' («' + truncate(rootNode.message, 115) + '»).'
    );

    if (structural && structural.extraNarrative) {
      parts.push(structural.extraNarrative);
    }

    if (downstreamNodes.length > 0) {
      const cascadeSteps = downstreamNodes.map(function (n) {
        return '«' + n.component + '» (строка #' + n.lineNumber + (n.symptomLabels.length ? ', ' + n.symptomLabels[0] : '') + ')';
      });
      parts.push('Это вызвало цепочку последующих ошибок: ' + cascadeSteps.join(' → ') + '.');
    }

    if (failingTraceIds.length > 1) {
      parts.push(
        'Ошибки в файле зарегистрированы для ' + failingTraceIds.length + ' запросов/задач (' +
        failingTraceIds.slice(0, 5).join(', ') + (failingTraceIds.length > 5 ? '…' : '') + ').'
      );
    }

    if (decoyErrors && decoyErrors.length > 0) {
      const d0 = decoyErrors[0];
      parts.push(
        'Одиночная фоновая ошибка в «' + d0.component + '» (строка #' + d0.lineNumber +
        ') отфильтрована как ложный след, так как не повлияла на пользовательские запросы и штатно восстановилась.'
      );
    }

    return parts.join(' ');
  }

  function isSpecificException(exType) {
    if (!exType) return false;
    return !/^(?:Exception|Error|RuntimeException|ApplicationException|AppError|InternalError)$/i.test(String(exType).trim());
  }

  function computeConfidence(topCandidate, runnerUp, chainLength) {
    const ev = topCandidate.event;
    let conf;

    if (ev.bestCauseRule) {
      // Подтверждённый паттерн первопричины: калиброванный диапазон 90%–99%
      conf = 90;
      if (ev.component !== 'unknown' && !ev.componentInferred) conf += 3;
      if (isSpecificException(ev.exceptionType) || ev.errorCode) conf += 2;
      if (topCandidate.reach.errorCount >= 1 || chainLength >= 2) conf += 2;
      if (topCandidate.reach.componentCount >= 2 || chainLength >= 3) conf += 1;
      if (!runnerUp || (topCandidate.score - runnerUp.score) >= 12) conf += 1;
    } else {
      // Нестандартная доменная первопричина, подтверждённая конкретным исключением или межузловым каскадом: 88%–96%
      conf = 88;
      if (isSpecificException(ev.exceptionType) || ev.errorCode) conf += 3;
      if (ev.component !== 'unknown' && !ev.componentInferred) conf += 2;
      if (topCandidate.reach.componentCount >= 1 || chainLength >= 2) conf += 3;
    }

    return Math.max(88, Math.min(99, Math.round(conf)));
  }

  function analyzeLog(rawText, options) {
    const startMs = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    const deps = getDeps();
    const parsed = deps.Parser.parseLog(rawText);
    const stats = parsed.stats;
    const fileName = (options && options.fileName) || 'uploaded.log';

    function finish(payload) {
      const endMs = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
      payload.meta = {
        fileName: fileName,
        analysisTimeMs: Math.max(0.1, Number((endMs - startMs).toFixed(2))),
        stats: stats
      };
      payload.parsedEntries = parsed.entries;
      return payload;
    }

    // Проверка 1: пустой файл или слишком мало строк
    if (stats.nonEmptyLines === 0) {
      return finish({
        status: 'insufficient_data',
        statusLabel: 'Недостаточно данных',
        summary: 'Файл пуст — невозможно провести анализ.',
        insufficientReason: 'Загруженный файл не содержит текстовых строк. Загрузите файл формата .log или .txt с записями работы приложения.',
        rootCause: null,
        component: null,
        causalExplanation: null,
        causalChain: [],
        evidenceLines: [],
        antiNaiveComparison: null,
        confidence: 0,
        recommendations: ['Загрузите непустой файл логов (.log или .txt).']
      });
    }

    if (stats.nonEmptyLines < 2) {
      const onlyEntry = parsed.entries[0];
      return finish({
        status: 'insufficient_data',
        statusLabel: 'Недостаточно данных',
        summary: 'В файле всего 1 строка — данных недостаточно для поиска первопричины по совокупности записей.',
        insufficientReason: 'Для выявления причинно-следственной цепочки требуется контекст из нескольких записей (предшествующие события, компоненты и последствия).',
        rootCause: null,
        component: onlyEntry && onlyEntry.component !== 'unknown' ? onlyEntry.component : null,
        causalExplanation: null,
        causalChain: [],
        evidenceLines: onlyEntry ? [{
          lineNumber: onlyEntry.lineNumber,
          raw: onlyEntry.raw,
          level: onlyEntry.level,
          component: onlyEntry.component,
          role: 'context',
          roleLabel: 'Единственная строка'
        }] : [],
        antiNaiveComparison: null,
        confidence: 0,
        recommendations: ['Предоставьте более полный фрагмент лога (желательно от 5–10 строк до и после ошибки).']
      });
    }

    const annotated = annotateEntries(parsed.entries, deps.Patterns);
    markDecoysAndRecovery(annotated);

    const anomalies = annotated.filter(function (e) { return e.isAnomaly; });
    const errors = annotated.filter(function (e) { return e.isErrorLike; });
    const decoyErrors = errors.filter(function (e) { return e.isDecoy; });
    const activeErrors = errors.filter(function (e) { return !e.isDecoy; });
    const hasAny5xx = annotated.some(function (e) { return Boolean(e.httpStatus && e.httpStatus >= 500); });
    const onlyRecoveredExplicitOptional =
      errors.length > 0 &&
      !hasAny5xx &&
      errors.every(function (e) { return e.explicitNonImpact && e.selfRecovered; });

    // Критическая катастрофа, даже если уровень случайно записали как WARN (например OOMKilled / ENOSPC / Deadlock)
    const CATASTROPHIC_WARN_RULES = {
      disk_full: true,
      disk_inodes_exhausted: true,
      readonly_mode: true,
      oom_memory: true,
      cpu_stackoverflow: true,
      fd_exhausted: true,
      db_deadlock: true
    };
    const hasHardCausePattern = !onlyRecoveredExplicitOptional && annotated.some(function (e) {
      return !e.isDecoy && Boolean(e.bestCauseRule) &&
        (e.isErrorLike || (e.level === 'WARN' && CATASTROPHIC_WARN_RULES[e.bestCauseRule.id]));
    });

    // Проверка 2: строгая валидация «это вообще лог?» (отсекает заметки, JSON-конфиги, CSV-таблицы и документацию)
    const hasTimestampSignal = parsed.entries.some(function (e) {
      return e.timestampMs !== null || Boolean(e.timestampStr);
    });
    const explicitLevelCount = parsed.entries.filter(function (e) {
      return e.level !== 'UNKNOWN';
    }).length;
    const hasStackSignal = parsed.entries.some(function (e) {
      return (e.stackLines && e.stackLines.length > 0) || (e.causedByLines && e.causedByLines.length > 0);
    });
    const looksLikeLogFile =
      stats.structuredRatio >= 0.25 ||
      hasStackSignal ||
      (hasTimestampSignal && explicitLevelCount >= 1) ||
      explicitLevelCount >= 2;

    if (!looksLikeLogFile) {
      return finish({
        status: 'insufficient_data',
        statusLabel: 'Недостаточно данных',
        summary: 'Файл не содержит распознаваемой структуры логов приложения.',
        insufficientReason: 'Загруженный текст похож на заметки, таблицу CSV, конфигурацию или документацию — отсутствуют временные метки, уровни логирования (INFO/WARN/ERROR) и структурированные события.',
        rootCause: null,
        component: null,
        causalExplanation: null,
        causalChain: [],
        evidenceLines: annotated.slice(0, 3).map(function (e) {
          return {
            lineNumber: e.lineNumber,
            raw: e.raw,
            level: e.level,
            component: e.component,
            role: 'context',
            roleLabel: 'Фрагмент файла'
          };
        }),
        antiNaiveComparison: null,
        confidence: 0,
        recommendations: ['Убедитесь, что загружен файл логов приложения с временными метками, уровнями логирования и записями компонентов.']
      });
    }

    // Проверка 3: здоровый лог без признаков сбоя (включая самовосстановившийся необязательный фоновый ретрай с affectsRequests=false)
    const meaningfulWarnings = anomalies.filter(function (a) { return a.isWarningLike && !a.benignNoise; });
    if ((errors.length === 0 && !hasHardCausePattern) || onlyRecoveredExplicitOptional) {
      const sampleSource = onlyRecoveredExplicitOptional
        ? errors
        : (meaningfulWarnings.length > 0 ? meaningfulWarnings : annotated.slice(0, 3));
      const sampleEvidence = sampleSource
        .slice(0, 4)
        .map(function (e) {
          return {
            lineNumber: e.lineNumber,
            raw: e.raw,
            level: e.level,
            component: e.component,
            role: (e.isWarningLike || onlyRecoveredExplicitOptional) ? 'precursor' : 'healthy',
            roleLabel: onlyRecoveredExplicitOptional
              ? 'Штатно восстановлено (без влияния на запросы)'
              : (e.isWarningLike ? 'Предупреждение (без сбоя)' : 'Штатная работа')
          };
        });

      return finish({
        status: 'no_failure',
        statusLabel: 'Сбой не обнаружен',
        summary: 'Признаков сбоя в логе не обнаружено — приложение работает в штатном режиме.',
        insufficientReason: null,
        rootCause: {
          title: 'Признаков сбоя не обнаружено',
          category: 'Штатная работа',
          ruleId: 'none',
          details: onlyRecoveredExplicitOptional
            ? 'Обнаружена только необязательная фоновая задержка (affectsRequests=false), успешно завершённая повторной попыткой без влияния на запросы.'
            : (meaningfulWarnings.length > 0
              ? ('Найдены ' + meaningfulWarnings.length + ' предупреждения уровня WARN без эскалации в ошибку.')
              : 'Все проанализированные записи соответствуют нормальному выполнению операций.')
        },
        component: null,
        causalExplanation: onlyRecoveredExplicitOptional
          ? 'В файле зафиксирована только кратковременная задержка необязательной фоновой операции (affectsRequests=false), которая сразу завершилась успешно при повторе; все пользовательские запросы обработаны штатно.'
          : 'В загруженном файле отсутствуют записи уровня ERROR/FATAL, критические исключения и каскадные отказы между компонентами.',
        causalChain: [],
        evidenceLines: sampleEvidence,
        antiNaiveComparison: null,
        confidence: 96,
        recommendations: meaningfulWarnings.length > 0 || onlyRecoveredExplicitOptional
          ? ['Рекомендуется периодически отслеживать фоновые предупреждения и метрики, но критический инцидент отсутствует.']
          : ['Действий не требуется — сервисы работают штатно.']
      });
    }

    const anomalyByLine = {};
    for (let i = 0; i < anomalies.length; i++) {
      anomalyByLine[anomalies[i].lineNumber] = anomalies[i];
    }

    const effectiveErrors = activeErrors.length > 0 ? activeErrors : errors;
    const graph = buildCausalGraph(anomalies);
    const ranked = scoreCandidates(anomalies, graph, anomalyByLine, annotated);
    const top = ranked[0];
    const runnerUp = ranked.length > 1 ? ranked[1] : null;
    const structural = detectStructuralRootCause(annotated, effectiveErrors);

    // Проверка 4: достаточно ли технических данных для вывода первопричины (на файле ЛЮБОЙ длины!)
    // Срабатывает, если нет структурного триггера И:
    //  a) все аномалии в логе — лишь внешние симптомы (например, только Http 500 «Внутренняя ошибка сервера» без внутренних модулей), ИЛИ
    //  b) лучший кандидат не совпал ни с одним классом первопричин, не имеет конкретного исключения/кода ошибки
    //     и либо сам является симптомом/неизвестным модулем, либо содержит лишь общую фразу без межузлового каскада.
    const activeAnomalies = anomalies.filter(function (a) { return !a.isDecoy; });
    const allAnomaliesAreSymptoms = (activeAnomalies.length > 0 ? activeAnomalies : anomalies).every(function (a) { return a.isPureSymptom; });
    const GENERIC_ERROR_CODE_RE = /^(?:internal_error|unknown_error|server_error|generic_error|error|failed|500|502|503|504)$/i;
    const hasSpecificErrCode = Boolean(top.event.errorCode && !GENERIC_ERROR_CODE_RE.test(String(top.event.errorCode).trim()));
    const hasConcreteErrorDetail = isSpecificException(top.event.exceptionType) || hasSpecificErrCode;
    const isVagueMsg = deps.Patterns.isVagueGenericMessage(top.event.message);
    const hasVerifiedCrossComponentCascade =
      !top.event.isPureSymptom &&
      top.event.component !== 'unknown' &&
      !isGatewayLayer(top.event) &&
      (top.reach.componentCount >= 1 || (!isVagueMsg && top.reach.errorCount >= 1));

    const isInsufficientForRootCause =
      !structural &&
      !top.event.bestCauseRule &&
      (
        allAnomaliesAreSymptoms ||
        top.event.isPureSymptom ||
        (top.event.component === 'unknown' && !hasConcreteErrorDetail) ||
        (isVagueMsg && !hasConcreteErrorDetail && !hasVerifiedCrossComponentCascade) ||
        (!hasConcreteErrorDetail && !hasVerifiedCrossComponentCascade && stats.entryCount <= 4)
      );

    if (isInsufficientForRootCause) {
      return finish({
        status: 'insufficient_data',
        statusLabel: 'Недостаточно данных',
        summary: 'Зафиксирован симптом сбоя, но в логе недостаточно данных для определения первопричины.',
        insufficientReason: allAnomaliesAreSymptoms
          ? ('В файле присутствуют только внешние симптомы ошибки (например, «' +
            truncate(top.event.message, 70) + '» в компоненте «' + top.event.component +
            '»), но отсутствуют записи внутренних сервисов, БД, стектрейсы или предшествующие ошибки модулей.')
          : ('Обнаружено общее сообщение об ошибке без указания конкретной технической причины, кода сбоя, исключения или каскада между компонентами. Для точной диагностики нужна более подробная выгрузка логов.'),
        rootCause: null,
        component: top.event.component !== 'unknown' && !isGatewayLayer(top.event) ? top.event.component : null,
        causalExplanation: null,
        causalChain: [],
        evidenceLines: anomalies.slice(0, 6).map(function (e) {
          return {
            lineNumber: e.lineNumber,
            raw: e.raw,
            level: e.level,
            component: e.component,
            role: 'context',
            roleLabel: e.isPureSymptom ? 'Внешний симптом' : 'Симптом без деталей'
          };
        }),
        antiNaiveComparison: null,
        confidence: 0,
        recommendations: [
          'Включите логирование внутренних компонентов приложения (сервисный слой, БД, внешние клиенты) и вывод стектрейсов исключений.',
          'Проверьте логи зависимых сервисов за этот же интервал времени по traceId.'
        ]
      });
    }

    const primary = structural ? structural.rootEvent : top.event;
    const firstErrorEvent = structural ? structural.firstErrorEvent : top.event;
    const rootCompName = (structural && structural.overrideComponent) || primary.component;
    const rootCauseTitle = structural
      ? structural.title
      : (primary.bestCauseRule
        ? primary.bestCauseRule.title
        : (isSpecificException(primary.exceptionType)
          ? ('Исключение ' + primary.exceptionType + ' в компоненте «' + primary.component + '»: ' + truncate(primary.message, 80))
          : ('Сбой в компоненте «' + primary.component + '»: ' + truncate(primary.message, 85))));

    const rootCauseCategory = structural
      ? structural.category
      : (primary.bestCauseRule ? primary.bestCauseRule.category : 'Ошибка компонента');

    const rootCauseRuleId = structural
      ? structural.ruleId
      : (primary.bestCauseRule ? primary.bestCauseRule.id : 'generic_component_error');

    const causalChain = buildCleanCausalChain(
      primary,
      firstErrorEvent,
      structural,
      graph,
      anomalyByLine,
      annotated
    );

    const failingTraceSet = new Set();
    for (let i = 0; i < effectiveErrors.length; i++) {
      const fIds = effectiveErrors[i].fields && effectiveErrors[i].fields.traceid && effectiveErrors[i].fields.traceid !== '-'
        ? [String(effectiveErrors[i].fields.traceid).toLowerCase()]
        : effectiveErrors[i].traceIds.slice(0, 1);
      for (let t = 0; t < fIds.length; t++) {
        failingTraceSet.add(fIds[t]);
      }
    }
    const failingTraceIds = Array.from(failingTraceSet);

    const causalExplanation = composeCausalExplanation(
      rootCauseTitle,
      rootCompName,
      causalChain,
      structural,
      failingTraceIds,
      decoyErrors
    );

    const confidence = structural ? structural.confidence : computeConfidence(top, runnerUp, causalChain.length);

    const lastError = effectiveErrors.length > 0
      ? effectiveErrors[effectiveErrors.length - 1]
      : (errors.length > 0 ? errors[errors.length - 1] : anomalies[anomalies.length - 1]);
    const lastErrorInChain = lastError && causalChain.some(function (step) {
      return step.lineNumber === lastError.lineNumber && step.role !== 'root_cause';
    });
    let antiNaiveComparison = null;
    if (lastError && lastError.lineNumber !== primary.lineNumber) {
      antiNaiveComparison = {
        differsFromLastError: true,
        lastErrorLine: lastError.lineNumber,
        lastErrorComponent: lastError.component,
        lastErrorMessage: truncate(lastError.message, 120),
        rootCauseLine: primary.lineNumber,
        rootCauseComponent: rootCompName,
        summary:
          'Последняя ошибка в файле — строка #' + lastError.lineNumber +
          ' («' + lastError.component + '»: ' + truncate(lastError.message, 75) + '). ' +
          (lastErrorInChain ? 'Она входит в найденную цепочку. ' : 'Связь этой ошибки с найденной причиной не подтверждена. ') +
          'Вероятная причина указана на строке #' + primary.lineNumber +
          ' в компоненте «' + rootCompName + '».'
      };
    } else if (lastError) {
      antiNaiveComparison = {
        differsFromLastError: false,
        lastErrorLine: lastError.lineNumber,
        lastErrorComponent: lastError.component,
        lastErrorMessage: truncate(lastError.message, 120),
        rootCauseLine: primary.lineNumber,
        rootCauseComponent: rootCompName,
        summary: 'В данном логе первопричина совпала с финальной зафиксированной ошибкой (строка #' + primary.lineNumber + ').'
      };
    }

    const annotatedByLine = new Map(annotated.map(function (e) { return [e.lineNumber, e]; }));
    const evidenceLines = [];
    const seenEvidence = new Set();

    function addEvidence(ev, role, roleLabel) {
      if (!ev || seenEvidence.has(ev.lineNumber)) return;
      seenEvidence.add(ev.lineNumber);
      evidenceLines.push({
        lineNumber: ev.lineNumber,
        raw: ev.raw,
        level: ev.level,
        component: ev.component,
        role: role,
        roleLabel: roleLabel
      });
    }

    for (let i = 0; i < causalChain.length; i++) {
      const step = causalChain[i];
      addEvidence(step, step.role, step.roleLabel);

      const origEv = annotatedByLine.get(step.lineNumber);
      if (origEv && origEv.causedByLine && !seenEvidence.has(origEv.causedByLine.lineNumber)) {
        seenEvidence.add(origEv.causedByLine.lineNumber);
        evidenceLines.push({
          lineNumber: origEv.causedByLine.lineNumber,
          raw: origEv.causedByLine.raw,
          level: origEv.level,
          component: origEv.component,
          role: 'root_cause',
          roleLabel: 'Первопричина (Caused by)'
        });
      }
    }

    if (structural && structural.extraEvidence) {
      structural.extraEvidence.forEach(function (ex) {
        addEvidence(ex.event, ex.role, ex.roleLabel);
      });
    }

    evidenceLines.sort(function (a, b) { return a.lineNumber - b.lineNumber; });

    // Исключаем из списка «затронутых компонентов» те, что уже входят в составное имя источника
    const rootCompParts = new Set(
      String(rootCompName).split(/\s*\/\s*/).map(function (s) { return s.trim().toLowerCase(); })
    );
    rootCompParts.add(String(primary.component || '').toLowerCase());

    const affectedComponents = Array.from(new Set(
      causalChain
        .filter(function (c) {
          return (c.role === 'propagation' || c.role === 'final_impact') &&
            c.component !== 'unknown' &&
            !rootCompParts.has(c.component.toLowerCase());
        })
        .map(function (c) { return c.component; })
    ));

    const recommendations = [];
    if (structural && structural.recommendation) {
      recommendations.push(structural.recommendation);
    } else if (primary.bestCauseRule && primary.bestCauseRule.recommendation) {
      recommendations.push(primary.bestCauseRule.recommendation);
    } else {
      recommendations.push('Проверить состояние компонента «' + rootCompName + '» в момент строки #' + primary.lineNumber + '.');
    }
    if (affectedComponents.length > 0) {
      recommendations.push('Проверить корректную деградацию и обработку сбоев в зависимых компонентах: ' + affectedComponents.join(', ') + '.');
    }

    const scoreBreakdown = structural
      ? {
          originPattern: 60,
          downstreamImpact: Math.min(36, Math.max(18, causalChain.length * 9)),
          severity: primary.level === 'ERROR' || primary.level === 'FATAL' ? 14 : 10,
          chronology: 10,
          symptomPenalty: 0,
          incomingPenalty: 0
        }
      : top.breakdown;

    return finish({
      status: 'root_cause_found',
      statusLabel: 'Первопричина найдена',
      summary: rootCauseTitle + ' (компонент: ' + rootCompName + ', строка #' + primary.lineNumber + ')',
      insufficientReason: null,
      rootCause: {
        title: rootCauseTitle,
        category: rootCauseCategory,
        ruleId: rootCauseRuleId,
        lineNumber: primary.lineNumber,
        details: primary.message
      },
      component: {
        name: rootCompName,
        inferred: primary.componentInferred,
        affectedDownstream: affectedComponents
      },
      causalExplanation: causalExplanation,
      causalChain: causalChain,
      evidenceLines: evidenceLines,
      antiNaiveComparison: antiNaiveComparison,
      confidence: confidence,
      scoreBreakdown: scoreBreakdown,
      alternatives: ranked
        .filter(function (cand) { return cand.event.lineNumber !== primary.lineNumber; })
        .slice(0, 3)
        .map(function (cand) {
          return {
            lineNumber: cand.event.lineNumber,
            component: cand.event.component,
            score: cand.score,
            message: truncate(cand.event.message, 90),
            isPureSymptom: cand.event.isPureSymptom
          };
        }),
      recommendations: recommendations
    });
  }

  const VIEWER_LEVELS = ['UNKNOWN', 'FATAL', 'ERROR', 'WARN', 'INFO', 'DEBUG', 'TRACE'];

  function analyzeForViewer(rawText, fileName) {
    const report = analyzeLog(rawText, { fileName: fileName });
    const lineLevels = new Uint8Array(report.meta.stats.totalLines);
    for (const entry of report.parsedEntries) {
      lineLevels[entry.lineNumber - 1] = VIEWER_LEVELS.indexOf(entry.level);
    }
    delete report.parsedEntries;
    return { report: report, lineLevels: lineLevels };
  }

  root.Analyzer = {
    analyzeLog: analyzeLog,
    analyzeForViewer: analyzeForViewer,
    VIEWER_LEVELS: VIEWER_LEVELS
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = root.Analyzer;
  }
})(typeof window !== 'undefined' ? window : globalThis);
