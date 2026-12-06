/* LogRCA — фоновый запуск движка анализа в браузере. */
'use strict';

const version = self.location.search;
importScripts('parser.js' + version, 'patterns.js' + version, 'analyzer.js' + version);

self.onmessage = function (event) {
  const data = event.data || {};
  try {
    const result = self.LogRCA.Analyzer.analyzeLog(data.raw, { fileName: data.name });
    result.parsedEntries = result.parsedEntries.map(function (entry) {
      return { lineNumber: entry.lineNumber, level: entry.level };
    });
    self.postMessage(result);
  } catch (error) {
    self.postMessage(null);
  }
};
