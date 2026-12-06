'use strict';

importScripts('../js/parser.js', '../js/patterns.js', '../js/analyzer.js');

self.onmessage = ({ data }) => {
  const result = LogRCA.Analyzer.analyzeLog(data.raw, { fileName: data.name });
  // The reader already has the source text. Only line levels are needed for its filters.
  result.parsedEntries = result.parsedEntries.map(({ lineNumber, level }) => ({ lineNumber, level }));
  self.postMessage(result);
};
