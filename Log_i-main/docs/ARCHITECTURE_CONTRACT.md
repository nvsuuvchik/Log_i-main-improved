# Архитектурный контракт между движком (Артём) и интерфейсом (Дима)

Этот документ фиксирует формат данных, который возвращает функция `LogRCA.Analyzer.analyzeLog(rawText, { fileName })`.  
Пока Артём соблюдает этот формат, Дима и Настикс могут спокойно развивать UI и бенчмарк независимо от внутренней реализации алгоритма (включая замену/дополнение движка на Python FastAPI или LLM в будущем).

---

## Вход

```js
LogRCA.Analyzer.analyzeLog(rawText, { fileName: 'case_01.log' })
```

- `rawText` (`string`): исходный текст файла `.log` или `.txt`
- `options.fileName` (`string`): имя файла для отчёта

---

## Выход (JSON-контракт)

```json
{
  "status": "root_cause_found | no_failure | insufficient_data",
  "statusLabel": "Первопричина найдена",
  "summary": "Исчерпание пула подключений к базе данных (компонент: db-pool, строка #9)",
  "insufficientReason": null,
  "rootCause": {
    "title": "Исчерпание пула подключений к базе данных",
    "category": "База данных",
    "ruleId": "db_pool_exhausted",
    "lineNumber": 9,
    "details": "req_id=REQ-4012 Connection pool exhausted..."
  },
  "component": {
    "name": "db-pool",
    "inferred": false,
    "affectedDownstream": ["payment-service", "order-service", "api-gateway"]
  },
  "causalExplanation": "Первым признаком деградации стала запись на строке #7...",
  "causalChain": [
    {
      "step": 1,
      "role": "precursor | root_cause | propagation | final_impact",
      "roleLabel": "Первопричина",
      "component": "db-pool",
      "lineNumber": 9,
      "timestamp": "2026-11-28 14:01:05.004",
      "level": "ERROR",
      "message": "...",
      "raw": "...",
      "linkReason": "общий ID запроса (req-4012)",
      "symptomLabels": []
    }
  ],
  "evidenceLines": [
    {
      "lineNumber": 9,
      "raw": "2026-11-28 14:01:05.004 ERROR [db-pool] ...",
      "level": "ERROR",
      "component": "db-pool",
      "role": "root_cause",
      "roleLabel": "Первопричина"
    }
  ],
  "antiNaiveComparison": {
    "differsFromLastError": true,
    "lastErrorLine": 14,
    "lastErrorComponent": "api-gateway",
    "rootCauseLine": 9,
    "rootCauseComponent": "db-pool",
    "summary": "Последняя ошибка в файле — строка #14..."
  },
  "confidence": 94,
  "scoreBreakdown": {
    "originPattern": 54,
    "downstreamImpact": 36,
    "severity": 14,
    "chronology": 10,
    "symptomPenalty": 0,
    "incomingPenalty": 0
  },
  "recommendations": ["Увеличить размер пула соединений БД..."],
  "meta": {
    "fileName": "case_01.log",
    "analysisTimeMs": 1.2,
    "stats": {
      "totalLines": 14,
      "nonEmptyLines": 14,
      "levelCounts": { "ERROR": 4, "WARN": 4, "INFO": 6 },
      "components": ["api-gateway", "order-service", "payment-service", "db-pool"]
    }
  }
}
```

## Правило работы в Git (чтобы не было конфликтов)
1. **Артём** работает в ветке `feat/engine-*` и правит только `js/parser.js`, `js/patterns.js`, `js/analyzer.js`.
2. **Дима** работает в ветке `feat/ui-*` и правит только `index.html`, `css/styles.css`, `js/graph.js`, `js/app.js`.
3. **Настикс** работает в ветке `feat/benchmark-*` и правит `js/samples.js`, `js/benchmark.js` и `sample_logs/`.
4. **Тимлид** ревьюит и вливает ветки в `main`.
