(() => {
  'use strict';
  const root = window.LogPulseV2 = window.LogPulseV2 || {};
  const maxScrollHeight = 16000000;
  const scrollBuffer = 500;

  class RowHeights {
    constructor(count, estimate) {
      this.count = count;
      this.estimate = estimate;
      this.tree = new Float64Array(count + 1);
      this.measured = new Map();
    }
    top(end) {
      let total = end * this.estimate;
      for (let i = end; i > 0; i -= i & -i) total += this.tree[i];
      return total;
    }
    set(index, height) {
      const previous = this.measured.get(index) ?? this.estimate;
      if (previous === height) return false;
      this.measured.set(index, height);
      for (let i = index + 1; i <= this.count; i += i & -i) this.tree[i] += height - previous;
      return true;
    }
    row(offset) {
      let index = 0, top = 0, bit = 1;
      while (bit * 2 <= this.count) bit *= 2;
      for (; bit >= 1; bit >>= 1) {
        const next = index + bit;
        if (next > this.count) continue;
        const height = bit * this.estimate + this.tree[next];
        if (top + height <= offset) {
          index = next;
          top += height;
        }
      }
      return Math.min(index, Math.max(0, this.count - 1));
    }
  }

  root.createJournal = function ({ viewport, body, counter, query, filter, onFilterChange }) {
    const windowRows = document.createElement('div');
    windowRows.className = 'log-window';
    body.replaceChildren(windowRows);
    let lines = [], visible = [], settings = {}, levels = new Map(), evidence = new Map();
    let heights = new RowHeights(0, 25);
    let needle = '', selected = 0, frame = 0, debounce = 0, lastWidth = 0;
    let causeLine = 0, previousStart = -1, previousEnd = -1;
    let revision = 0;

    function estimate() {
      return (settings.font || 13) * 1.52 + 6;
    }
    function total() {
      return heights.top(visible.length);
    }
    function ratio() {
      const size = total();
      return size > maxScrollHeight ? (size - viewport.clientHeight) / (maxScrollHeight - viewport.clientHeight) : 1;
    }
    function logicalTop() {
      return viewport.scrollTop * ratio();
    }
    function paintHeight() {
      body.style.height = Math.min(maxScrollHeight, total()) + 'px';
    }
    function anchor() {
      const offset = logicalTop();
      const index = heights.row(offset);
      return { line: visible[index], offset: offset - heights.top(index) };
    }
    function virtualScroll(top) {
      viewport.scrollTop = Math.max(0, top) / ratio();
    }
    function resetSizes(position) {
      revision++;
      previousStart = previousEnd = -1;
      heights = new RowHeights(visible.length, estimate());
      paintHeight();
      const index = findLine(position?.line);
      virtualScroll(index < 0 ? 0 : heights.top(index) + Math.min(position.offset, estimate() - 1));
      render();
    }

    function findLine(line) {
      let low = 0, high = visible.length;
      while (low < high) {
        const mid = Math.floor((low + high) / 2);
        if (visible[mid] < line) low = mid + 1;
        else high = mid;
      }
      return visible[low] === line ? low : -1;
    }

    function appendText(node, text) {
      if (!needle) {
        node.textContent = text || ' ';
        return;
      }
      const lower = text.toLowerCase();
      let from = 0;
      let match = lower.indexOf(needle);
      let shown = 0;
      while (match >= 0 && shown < 80) {
        const mark = document.createElement('mark');
        mark.textContent = text.slice(match, match + needle.length);
        node.append(text.slice(from, match), mark);
        from = match + needle.length;
        match = lower.indexOf(needle, from);
        shown++;
      }
      node.append(text.slice(from));
    }

    function rowAt(index) {
      const n = visible[index];
      const row = document.createElement('div');
      row.className = 'log-row';
      row.dataset.line = n;
      row.dataset.index = index;
      const level = levels.get(n);
      const event = evidence.get(n);
      if (level === 'WARN') row.classList.add('warning');
      if (level === 'ERROR' || level === 'FATAL') row.classList.add('error');
      if (event) row.classList.add('key');
      if (n === causeLine) row.classList.add('cause');
      if (n === selected) row.classList.add('selected');
      if (event) {
        row.title = event.roleLabel;
        row.dataset.role = event.role;
      }
      const label = document.createElement('span');
      label.className = 'ln';
      label.textContent = n;
      const content = document.createElement('span');
      content.className = 'raw';
      appendText(content, lines[n - 1]);
      row.append(label, content);
      return row;
    }

    function render() {
      cancelAnimationFrame(frame);
      frame = 0;
      if (!viewport.clientHeight) return;
      const offset = logicalTop();
      const start = heights.row(Math.max(0, offset - scrollBuffer));
      const end = Math.min(visible.length, heights.row(offset + viewport.clientHeight + scrollBuffer) + 1);
      if (start !== previousStart || end !== previousEnd) {
        previousStart = start;
        previousEnd = end;
        const frag = document.createDocumentFragment();
        for (let i = start; i < end; i++) frag.append(rowAt(i));
        windowRows.replaceChildren(frag);
        let changed = false;
        const first = heights.row(offset);
        const relative = offset - heights.top(first);
        for (const row of windowRows.children) {
          changed = heights.set(Number(row.dataset.index), row.getBoundingClientRect().height) || changed;
        }
        if (changed) {
          paintHeight();
          virtualScroll(heights.top(first) + relative);
          const currentRevision = revision;
          frame = requestAnimationFrame(() => { if (currentRevision === revision) render(); });
        }
      }
      windowRows.style.transform = 'translateY(' + (heights.top(start) - logicalTop() + viewport.scrollTop) + 'px)';
    }

    function rebuild(position = anchor()) {
      needle = query.value.trim().toLowerCase();
      const mode = filter.value;
      onFilterChange(mode);
      visible = [];
      for (let index = 0; index < lines.length; index++) {
        const n = index + 1;
        const level = levels.get(n) || 'UNKNOWN';
        if (mode === 'evidence' && !evidence.has(n)) continue;
        if (mode === 'anomaly' && level !== 'ERROR' && level !== 'FATAL' && level !== 'WARN') continue;
        if (mode !== 'all' && mode !== 'evidence' && mode !== 'anomaly' && level !== mode) continue;
        if (needle && !lines[index].toLowerCase().includes(needle)) continue;
        visible.push(n);
      }
      counter.textContent = visible.length
        ? `${visible.length.toLocaleString('ru-RU')} из ${lines.length.toLocaleString('ru-RU')} строк`
        : lines.length ? 'По текущему фильтру строк нет.' : 'Журнал пуст.';
      resetSizes(position);
    }

    function update(config) {
      const position = anchor();
      const reflow = config.font !== settings.font || config.wrap !== settings.wrap || config.numbers !== settings.numbers;
      settings = config;
      viewport.classList.toggle('no-wrap', !settings.wrap);
      viewport.classList.toggle('no-numbers', !settings.numbers);
      if (reflow) resetSizes(position);
    }

    function setSource(raw, result, rootLine) {
      clearTimeout(debounce);
      lines = raw ? raw.split(/\r\n|\n|\r/) : [];
      if (lines.at(-1) === '') lines.pop();
      levels = new Map((result.parsedEntries || []).map((entry) => [entry.lineNumber, entry.level]));
      filter.querySelectorAll('[data-level]').forEach((option) => option.remove());
      for (const [level, count] of Object.entries(result.meta.stats.levelCounts || {})) {
        if (!count) continue;
        const option = new Option(level, level);
        option.dataset.level = '';
        filter.append(option);
      }
      selected = 0;
      query.value = '';
      filter.value = 'all';
      causeLine = rootLine;
      evidence = new Map((result.evidenceLines || []).map((entry) => [entry.lineNumber, entry]));
      rebuild({ line: 1, offset: 0 });
    }

    function setEvidence(entries, rootLine) {
      causeLine = rootLine;
      evidence = new Map(entries.map((entry) => [entry.lineNumber, entry]));
      rebuild();
    }

    function go(line) {
      if (!Number.isInteger(line) || line < 1 || line > lines.length) return false;
      clearTimeout(debounce);
      let index = findLine(line);
      const reset = index < 0 || query.value.trim().toLowerCase() !== needle;
      selected = line;
      if (reset) {
        query.value = '';
        filter.value = 'all';
        rebuild({ line, offset: 0 });
        index = findLine(line);
      }
      previousStart = -1;
      for (let pass = 0; pass < 2; pass++) {
        virtualScroll(heights.top(index) - viewport.clientHeight * .42);
        render();
      }
      counter.textContent += ` · строка ${line}${reset ? ' · фильтры сброшены для показа контекста' : ''}`;
      return true;
    }

    query.addEventListener('input', () => {
      clearTimeout(debounce);
      debounce = setTimeout(() => rebuild(), 120);
    });
    filter.addEventListener('change', () => { clearTimeout(debounce); rebuild(); });
    viewport.addEventListener('scroll', () => { if (!frame) frame = requestAnimationFrame(render); }, { passive: true });
    new ResizeObserver(() => {
      if (viewport.clientWidth !== lastWidth) {
        lastWidth = viewport.clientWidth;
        resetSizes(anchor());
      }
    }).observe(viewport);
    return { update, setSource, setEvidence, go, get lineCount() { return lines.length; } };
  };
})();
