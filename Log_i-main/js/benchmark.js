/**
 * LogRCA — Automated Benchmark & Metrics Evaluator
 * Зона ответственности в команде: Настикс (Аналитик)
 *
 * Автоматически прогоняет движок по эталонным кейсам и вычисляет метрики для постера:
 *  - Общая точность классификации статуса (Status Accuracy)
 *  - Точность определения компонента-источника (Component Accuracy)
 *  - Точность нахождения первопричины и номера строки (Root Cause & Line Accuracy)
 *  - Устойчивость к «наивной ошибке» (Anti-Last-Error Rate)
 *  - Среднее время анализа одного файла (Avg Latency, ms)
 */
(function (global) {
  'use strict';

  const root = (global.LogRCA = global.LogRCA || {});

  function runBenchmark(customCases) {
    const Analyzer = root.Analyzer || (typeof require === 'function' ? require('./analyzer.js') : null);
    const Samples = root.Samples || (typeof require === 'function' ? require('./samples.js') : null);
    const cases = customCases || Samples.DEMO_CASES;

    const results = [];
    let statusCorrect = 0;
    let incidentCases = 0;
    let edgeCases = 0;
    let edgeCorrect = 0;
    let componentCorrect = 0;
    let lineCorrect = 0;
    let ruleCorrect = 0;
    let antiNaiveExpected = 0;
    let antiNaiveCorrect = 0;
    let naiveOverallCorrect = 0;
    let naiveIncidentCorrect = 0;
    let totalTimeMs = 0;

    for (let i = 0; i < cases.length; i++) {
      const c = cases[i];
      const out = Analyzer.analyzeLog(c.content, { fileName: c.fileName });
      const exp = c.expected;
      totalTimeMs += out.meta.analysisTimeMs;

      const okStatus = out.status === exp.status;
      if (okStatus) statusCorrect++;

      let okComp = true;
      let okLine = true;
      let okRule = true;
      let okAntiNaive = true;

      // Наивный базовый алгоритм: берёт последнюю ERROR/FATAL строку файла как «причину»
      const naiveErrLine = out.antiNaiveComparison ? out.antiNaiveComparison.lastErrorLine : null;
      const naiveErrComp = out.antiNaiveComparison ? out.antiNaiveComparison.lastErrorComponent : null;
      let naivePassed = false;

      if (exp.status === 'root_cause_found') {
        incidentCases++;
        okComp = Boolean(out.component && out.component.name.toLowerCase() === String(exp.component).toLowerCase());
        okLine = Boolean(out.rootCause && out.rootCause.lineNumber === exp.rootCauseLine);
        okRule = Boolean(out.rootCause && out.rootCause.ruleId === exp.ruleId);

        if (okComp) componentCorrect++;
        if (okLine) lineCorrect++;
        if (okRule) ruleCorrect++;

        naivePassed = Boolean(
          naiveErrLine === exp.rootCauseLine &&
          naiveErrComp && naiveErrComp.toLowerCase() === String(exp.component).toLowerCase()
        );
        if (naivePassed) {
          naiveIncidentCorrect++;
          naiveOverallCorrect++;
        }

        if (exp.mustDifferFromLastError) {
          antiNaiveExpected++;
          okAntiNaive = Boolean(out.antiNaiveComparison && out.antiNaiveComparison.differsFromLastError);
          if (okAntiNaive) antiNaiveCorrect++;
        }
      } else {
        edgeCases++;
        if (okStatus) edgeCorrect++;
        // На здоровом логе наивный алгоритм не находит ERROR и случайно совпадает; на insufficient_data с 500 — ошибается
        const hasAnyErr = ((out.meta.stats.levelCounts.ERROR || 0) + (out.meta.stats.levelCounts.FATAL || 0)) > 0;
        naivePassed = exp.status === 'no_failure' && !hasAnyErr;
        if (naivePassed) naiveOverallCorrect++;
      }

      const passed = okStatus && okComp && okLine && okRule && okAntiNaive;

      results.push({
        id: c.id,
        fileName: c.fileName,
        title: c.title,
        expectedStatus: exp.status,
        actualStatus: out.status,
        expectedComponent: exp.component || '—',
        actualComponent: out.component ? out.component.name : '—',
        expectedLine: exp.rootCauseLine || '—',
        actualLine: out.rootCause && out.rootCause.lineNumber ? out.rootCause.lineNumber : '—',
        naiveComponent: naiveErrComp || '—',
        naiveLine: naiveErrLine || '—',
        naivePassed: naivePassed,
        confidence: out.confidence,
        timeMs: out.meta.analysisTimeMs,
        passed: passed,
        checks: { okStatus: okStatus, okComp: okComp, okLine: okLine, okRule: okRule, okAntiNaive: okAntiNaive }
      });
    }

    const total = cases.length || 1;
    const passedTotal = results.filter(function (r) { return r.passed; }).length;

    return {
      summary: {
        totalCases: cases.length,
        passedCases: passedTotal,
        incidentCases: incidentCases,
        edgeCases: edgeCases,
        overallAccuracyPct: Math.round((passedTotal / total) * 100),
        statusAccuracyPct: Math.round((statusCorrect / total) * 100),
        componentAccuracyPct: incidentCases > 0 ? Math.round((componentCorrect / incidentCases) * 100) : 100,
        lineAccuracyPct: incidentCases > 0 ? Math.round((lineCorrect / incidentCases) * 100) : 100,
        edgeCaseAccuracyPct: edgeCases > 0 ? Math.round((edgeCorrect / edgeCases) * 100) : 100,
        antiNaiveSuccessPct: antiNaiveExpected > 0 ? Math.round((antiNaiveCorrect / antiNaiveExpected) * 100) : 100,
        naiveBaselineAccuracyPct: Math.round((naiveOverallCorrect / total) * 100),
        naiveIncidentAccuracyPct: incidentCases > 0 ? Math.round((naiveIncidentCorrect / incidentCases) * 100) : 0,
        avgLatencyMs: Number((totalTimeMs / total).toFixed(2))
      },
      results: results
    };
  }

  root.Benchmark = {
    runBenchmark: runBenchmark
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = root.Benchmark;
  }
})(typeof window !== 'undefined' ? window : globalThis);
