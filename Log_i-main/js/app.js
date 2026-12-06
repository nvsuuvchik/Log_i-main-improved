(() => {
  'use strict';
  const engine = window.LogRCA;
  const ui = window.LogPulseV2;
  const $ = (id) => document.getElementById(id);
  const all = (selector, node = document) => Array.from(node.querySelectorAll(selector));
  const sizeLimit = 10000000;
  const storageKey = 'logpulse.rca.v2.settings';
  const defaults = { mode: 'immersive', theme: false, motion: true, intensity: 72, pointer: true, flow: true, navigation: true, threshold: 70, font: 13, numbers: true, wrap: true };
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const compactReplay = matchMedia('(max-width: 760px)');
  const uploadPrompts = [
    'Исследуем сбой?', 'Найдём причину.', 'Начать расследование', 'Что пошло не так?',
    'Разберём логи.', 'Загрузите логи.', 'Начать анализ.'
  ];
  let promptIndex = -1;
  const statusNames = { root_cause_found: 'Первопричина найдена', no_failure: 'Сбой не обнаружен', insufficient_data: 'Недостаточно данных' };
  const state = { result: null, display: null, settings: loadSettings(), request: 0, busy: false, selected: 0, view: 'graph', graph: null, zoom: 1 };

  const flow = ui.createFlow($('flow'));
  const logFilters = all('[data-log-filter]');
  const journal = ui.createJournal({
    viewport: $('journal'), body: $('log-body'), counter: $('log-count'), query: $('query'), filter: $('filter'),
    onFilterChange(mode) {
      logFilters.forEach(control => control.setAttribute('aria-pressed', control.dataset.logFilter === mode));
    }
  });
  const units = Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });

  function rotateUploadPrompt() {
    const next = Math.floor(Math.random() * (uploadPrompts.length - (promptIndex < 0 ? 0 : 1)));
    promptIndex = promptIndex >= 0 && next >= promptIndex ? next + 1 : next;
    $('drop-title').textContent = uploadPrompts[promptIndex];
  }

  function node(tag, value, className) {
    const element = document.createElement(tag);
    if (value !== undefined) element.textContent = value;
    if (className) element.className = className;
    return element;
  }

  function button(value, action, className = 'button') {
    const control = node('button', value, className);
    control.type = 'button';
    control.addEventListener('click', action);
    return control;
  }

  function loadSettings() {
    const settings = { ...defaults };
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey)) || {};
      for (const [key, value] of Object.entries(defaults)) {
        if (typeof value === 'boolean' && typeof saved[key] === 'boolean') settings[key] = saved[key];
      }
      if (Number.isInteger(saved.intensity) && saved.intensity >= 0 && saved.intensity <= 100) settings.intensity = saved.intensity;
      if (saved.theme === 1) settings.theme = true;
      if (saved.mode === 'analytical') settings.mode = saved.mode;
      if (Number.isInteger(saved.threshold) && saved.threshold >= 0 && saved.threshold <= 100) settings.threshold = saved.threshold;
      if (Number.isInteger(saved.font) && saved.font >= 10 && saved.font <= 22) settings.font = saved.font;
    } catch { /* The interface still works when storage is unavailable. */ }
    return settings;
  }

  function motion() {
    return state.settings.motion && state.settings.intensity > 0 && !reduce.matches && state.settings.mode === 'immersive';
  }

  function applySettings() {
    const settings = state.settings;
    const analytical = settings.mode === 'analytical';
    document.body.classList.toggle('analytical', analytical);
    $('result').setAttribute('aria-labelledby', analytical ? 'analysis-title' : 'result-title');
    $('chain').setAttribute('aria-labelledby', analytical ? 'analysis-chain-title' : 'chain-title');
    document.body.classList.toggle('no-motion', !motion());
    document.documentElement.style.setProperty('--log-size', settings.font + 'px');
    for (const [key, value] of Object.entries(settings)) {
      const control = $('settings').elements.namedItem(key);
      if (control.type === 'checkbox') control.checked = value;
      else control.value = value;
      if (control.type === 'range') {
        const progress = (value - Number(control.min)) / (Number(control.max) - Number(control.min));
        control.parentElement.style.setProperty('--level-fill', (progress * 100) + '%');
      }
    }
    document.body.classList.toggle('dark-report', settings.theme);
    $('theme-value').value = settings.theme ? 'Тёмная' : 'Светлая';
    $('intensity-setting').hidden = !settings.motion;
    $('threshold-value').value = settings.threshold + '%';
    $('intensity-value').value = settings.intensity + '%';
    $('font-value').value = settings.font + ' px';
    flow.update({ visible: settings.flow && !analytical, motion: motion(), pointer: settings.pointer, intensity: settings.intensity / 100 });
    journal.update(settings);
    if (state.result) applyGraphView();
    updateSceneNavigation();
  }

  function setSettings(patch) {
    const previous = state.settings;
    state.settings = { ...previous, ...patch };
    try { localStorage.setItem(storageKey, JSON.stringify(state.settings)); } catch {}
    const modeChanged = previous.mode !== state.settings.mode;
    const section = modeChanged && !$('investigation').hidden
      ? $(document.querySelector('#dots [aria-current]')?.hash.slice(1) || 'result')
      : null;
    applySettings();
    if (!state.result) return;

    const previousStatus = state.display.status;
    const thresholdChanged = previous.threshold !== state.settings.threshold;
    if (thresholdChanged) state.display = project(state.result);
    const statusChanged = state.display.status !== previousStatus;
    if (statusChanged) {
      initializeSelection();
      journal.setEvidence(state.display.evidenceLines, state.display.rootCause?.lineNumber || 0);
    }
    if (modeChanged || statusChanged) {
      renderInvestigation();
      if (section) navigateTo(section.hidden ? $('result') : section, { instant: true, focus: false, record: false });
      if (!$('investigation').hidden && location.hash === '#chain' && $('chain').hidden) {
        history.replaceState(null, '', '#result');
        navigateTo($('result'), { record: false, instant: true });
      }
      updateSceneNavigation();
    } else {
      if (thresholdChanged) renderSummary(state.display);
      if (previous.theme !== state.settings.theme && state.settings.mode === 'analytical') renderAnalyticalGraph();
    }
  }

  function project(result) {
    if (result.status !== 'root_cause_found') return result;
    if (result.rootCause && result.confidence > state.settings.threshold) return result;
    const insufficientReason = result.rootCause
      ? 'Уверенность движка ' + result.confidence + '%. Для показа причины она должна быть выше порога ' + state.settings.threshold + '%.'
      : 'Движок не вернул кандидат на первопричину.';
    return {
      ...result,
      status: 'insufficient_data',
      statusLabel: statusNames.insufficient_data,
      summary: 'Недостаточно данных для вывода о причине сбоя',
      insufficientReason,
      rootCause: null,
      component: null,
      causalExplanation: null,
      causalChain: [],
      evidenceLines: result.evidenceLines.map((event) => ({ ...event, role: 'context', roleLabel: 'Контекст' })),
      antiNaiveComparison: null,
      recommendations: result.recommendations
    };
  }

  function reportFacts(values) {
    const list = node('dl', undefined, 'facts');
    for (const [label, value] of values) {
      if (value === undefined || value === null) continue;
      const item = node('div');
      item.append(node('dt', label), node('dd', value));
      list.append(item);
    }
    return list;
  }

  function renderSummary(result) {
    const cause = result.status === 'root_cause_found' ? result.rootCause : null;
    const fullTitle = cause?.title || result.statusLabel;
    // Keep technical qualifiers available without typesetting long hostnames as a headline.
    const qualification = cause && /\s+\(([^()]+)\)$/.exec(fullTitle);
    const title = node('h2', qualification ? fullTitle.slice(0, qualification.index) : fullTitle, 'result-title');
    title.id = 'result-title';
    const meta = node('div', undefined, 'result-meta');
    meta.append(node('span', result.meta.fileName, 'tag'));
    if (result.component?.name) meta.append(node('span', result.component.name, 'tag'));
    if (cause?.category) meta.append(node('span', cause.category, 'tag'));
    if (cause?.lineNumber) meta.append(button('Строка ' + cause.lineNumber, () => goToLog(cause.lineNumber)));
    const section = $('result-summary');
    section.replaceChildren(node('p', cause ? result.statusLabel : 'Результат анализа', 'eyebrow'), title);
    if (qualification) section.append(node('p', qualification[1], 'result-context'));
    section.append(meta);
    if (!cause && result.summary && result.summary !== fullTitle) section.append(node('p', result.summary, 'lead'));
    if (result.insufficientReason) section.append(node('p', result.insufficientReason, 'lead'));
    if (result.rootCause?.details && result.rootCause.details !== result.summary) section.append(node('p', result.rootCause.details, 'lead'));
    if (result.component?.inferred) section.append(node('p', 'Компонент определён по содержимому записи.'));
    if (result.component?.affectedDownstream?.length) {
      section.append(node('p', 'Затронутые компоненты — ' + result.component.affectedDownstream.join(', ')));
    }
    const stats = result.meta.stats;
    const levels = stats.levelCounts || {};
    const countErrors = levels.ERROR !== undefined || levels.FATAL !== undefined ? (levels.ERROR || 0) + (levels.FATAL || 0) : undefined;
    const metrics = node('details', undefined, 'result-facts');
    metrics.append(node('summary', 'Статистика журнала'));
    metrics.append(reportFacts([
      ['Уверенность движка', result.confidence + '%'],
      ['Непустые строки', units.format(stats.nonEmptyLines)],
      ['События', stats.entryCount === undefined ? undefined : units.format(stats.entryCount)],
      ['Ошибки', countErrors], ['Предупреждения', levels.WARN],
      ['Компоненты', stats.components?.length],
      ['Время анализа', units.format(result.meta.analysisTimeMs) + ' мс']
    ]));
    section.append(metrics);
    const preview = $('root-preview');
    preview.replaceChildren();
    if (cause) {
      const openCause = () => {
        const index = result.causalChain.findIndex(step => step.lineNumber === cause.lineNumber || step.role === 'root_cause');
        if (index >= 0) navigateTo($('chain'), { eventIndex: index });
        else goToLog(cause.lineNumber);
      };
      const core = button('', openCause, 'root-preview');
      const ring = node('span', undefined, 'nucleus');
      ring.setAttribute('aria-hidden', 'true');
      ring.append(node('span', undefined, 'nucleus-anchor'));
      core.append(ring, node('strong', result.component?.name || 'Первопричина'));
      core.setAttribute('aria-label', 'Исследовать первопричину, ' + (result.component?.name || cause.title));
      const confidence = node('span', result.confidence + '% уверенности', 'core-confidence');
      core.append(confidence);
      ring.style.setProperty('--confidence', (result.confidence * 3.6) + 'deg');
      const instrument = node('div', undefined, 'cause-instrument');
      instrument.append(core);
      const pins = node('div', undefined, 'core-sources');
      pins.setAttribute('role', 'group');
      pins.setAttribute('aria-label', 'Исходные строки ключевых событий');
      const steps = result.causalChain;
      const keySteps = steps.length <= 5 ? steps : [steps[0], steps.find(event => event.role === 'root_cause'),
        steps.find(event => event.role === 'propagation'), steps[Math.floor(steps.length / 2)], steps.at(-1)];
      const marks = [...new Set(keySteps.filter(Boolean))].sort((a, b) => a.lineNumber - b.lineNumber);
      marks.forEach((event, index) => {
        const pin = button('#' + event.lineNumber, () => goToLog(event.lineNumber), 'source-pin');
        pin.setAttribute('aria-label', event.roleLabel + ' · ' + event.component + ' · открыть строку ' + event.lineNumber);
        pin.title = event.component + ' · ' + event.roleLabel;
        pin.dataset.side = index % 2 ? 'right' : 'left';
        const groupCount = Math.ceil((marks.length - index % 2) / 2);
        const y = (Math.floor(index / 2) + 1) / (groupCount + 1);
        const halfChord = Math.sqrt(1 - (2 * y - 1) ** 2) * .49;
        pin.style.setProperty('--pin-y', (100 * y) + '%');
        pin.style.setProperty('--pin-edge', (100 * (.5 + halfChord)) + '%');
        pins.append(pin);
      });
      if (marks.length) instrument.append(pins);
      preview.append(instrument);
      if (result.causalChain.length) section.append(button('Проследить цепочку', () => navigateTo($('chain')), 'button primary more'));
    } else {
      const mark = node('span', undefined, 'open-field');
      mark.setAttribute('aria-hidden', 'true');
      preview.append(mark);
      section.append(button('Открыть журнал', () => navigateTo($('logs')), 'button primary more'));
    }
    const next = result.causalChain.length ? 'chain' : 'logs';
    const onward = $('result').querySelector('[data-scene-link]');
    onward.href = '#' + next;
    onward.setAttribute('aria-label', next === 'chain' ? 'К анатомии сбоя' : 'К исходному журналу');
    const caveat = $('advice-context');
    caveat.hidden = !(result.recommendations.length && result.status === 'insufficient_data' && state.result.status === 'root_cause_found');
    caveat.textContent = caveat.hidden ? '' : 'Движок предложил эти действия для кандидата с уверенностью ' + result.confidence + '%. Порог отображения причины — ' + state.settings.threshold + '%.';
    const distribution = Object.entries(levels).filter(([, count]) => count > 0);
    if (distribution.length) {
      const line = node('p', undefined, 'distribution');
      distribution.forEach(([level, count]) => line.append(node('span', level + ' ' + units.format(count))));
      metrics.append(line);
    }
  }

  function initializeSelection() {
    const cause = state.display.causalChain.findIndex((event) => event.role === 'root_cause');
    state.selected = Math.max(0, cause);
  }

  function renderGraph(result) {
    const steps = result.causalChain;
    $('chain').querySelector('.comparison')?.remove();
    $('chain-description').textContent = result.causalExplanation || 'Для этого журнала движок не сформировал цепочку событий.';
    $('chain').hidden = !steps.length;
    $('graph-tools').hidden = !steps.length;
    state.graph = steps.length ? ui.makeGraph(steps, { onSelect: navigateEvent }) : null;
    $('graph').replaceChildren(...(state.graph ? [state.graph.svg] : []));
    $('event-list').replaceChildren(...steps.map((event, index) => {
      const item = node('li');
      const heading = node('h3');
      const control = button(event.component, () => navigateEvent(index), 'event-component');
      control.dataset.event = index;
      heading.append(control);
      const body = node('div', undefined, 'event-story');
      body.append(
        node('p', event.roleLabel, 'eyebrow event-role'),
        heading,
        node('p', [event.timestamp, event.level, 'строка ' + event.lineNumber].filter(Boolean).join(' · '), 'event-meta'),
        node('p', event.message || event.raw || '', 'event-message')
      );
      if (event.linkReason) {
        const reason = node('div', undefined, 'relation');
        reason.append(node('span', event.role === 'root_cause' ? 'Основание вывода' : 'Основание связи'), node('p', event.linkReason));
        body.append(reason);
      }
      if (event.symptomLabels?.length) body.append(node('p', event.symptomLabels.join(' · '), 'event-reason'));
      body.append(sourceLink(event.lineNumber));
      item.append(body);
      return item;
    }));
    applyGraphView();
    selectEvent(state.selected);
    if (result.antiNaiveComparison?.summary) {
      const explanation = node('p', result.antiNaiveComparison.summary, 'comparison');
      $('chain-description').after(explanation);
    }
  }

  function applyGraphView() {
    const graphic = !!state.graph && state.view === 'graph';
    const replay = graphic && motion() && state.display.causalChain.length > 1;
    $('chain').classList.toggle('replay-mode', replay);
    $('graph-scroller').hidden = !graphic;
    $('zoom').hidden = !graphic;
    $('event-list').hidden = !state.graph || (graphic && !replay);
    $('replay-caption').hidden = !replay;
    $('replay-footer').hidden = !replay;
    all('[data-view]').forEach((item) => item.setAttribute('aria-pressed', item.dataset.view === state.view));
    if (state.graph) {
      const scale = state.zoom * (replay && compactReplay.matches ? .63 : 1);
      const width = state.graph.width * scale;
      state.graph.svg.setAttribute('width', width);
      state.graph.svg.setAttribute('height', state.graph.height * scale);
      if (!replay) state.graph.trace(null);
    }
    updateSceneNavigation();
    $('zoom').querySelector('[data-zoom="reset"]').textContent = Math.round(state.zoom * 100) + '%';
  }

  function replayFocusLine() {
    const top = mast.offsetHeight;
    return top + (innerHeight - top) * (compactReplay.matches ? .72 : .61);
  }

  function navigateEvent(index) {
    selectEvent(index);
    if (!$('chain').classList.contains('replay-mode')) return;
    const card = $('event-list').children[index];
    const rect = card.getBoundingClientRect();
    const chainTop = $('chain').getBoundingClientRect().top - mast.offsetHeight;
    const delta = Math.max(chainTop, rect.top + rect.height / 2 - replayFocusLine());
    window.scrollTo({ top: window.scrollY + delta, behavior: 'smooth' });
  }

  function updateReplay(headerHeight) {
    const chain = $('chain');
    if ($('investigation').hidden || !chain.classList.contains('replay-mode')) return;
    const bounds = chain.getBoundingClientRect();
    if (bounds.top > headerHeight + 5 || bounds.bottom < headerHeight) return;
    const events = $('event-list').children;
    const line = replayFocusLine();
    let position = 0;
    let previous = 0;
    for (let i = 0; i < events.length; i++) {
      const rect = events[i].getBoundingClientRect();
      const center = rect.top + rect.height / 2;
      if (center >= line) {
        if (i) position = i - 1 + clampProgress((line - previous) / (center - previous));
        break;
      }
      position = i;
      previous = center;
    }
    const index = Math.round(position);
    if (index !== state.selected) selectEvent(index);
    const x = state.graph.trace(position);
    const scroller = $('graph-scroller');
    const scale = Number(state.graph.svg.getAttribute('width')) / state.graph.width;
    const cameraX = Math.max(0, x * scale - scroller.clientWidth / 2);
    if (Math.abs(scroller.scrollLeft - cameraX) > 1) scroller.scrollLeft = cameraX;
    chain.style.setProperty('--replay-progress', (position / (events.length - 1)).toFixed(4));
  }

  function sourceLink(line) {
    const source = button('', () => goToLog(line), 'source-link');
    source.append(node('span', 'Источник'), node('strong', state.display.meta.fileName + ' · строка ' + line + ' ↗'));
    return source;
  }

  function selectEvent(index) {
    state.selected = index;
    state.graph?.select(index);
    all('[data-event]', $('event-list')).forEach((control) => control.setAttribute('aria-pressed', Number(control.dataset.event) === index));
    const step = state.display.causalChain[index];
    if (step) {
      const count = state.display.causalChain.length;
      $('replay-count').textContent = (index + 1) + ' / ' + count;
      $('replay-component').textContent = step.component;
    }
    const pane = $('event-detail');
    pane.replaceChildren();
    if (!step) return;
    pane.append(node('h3', step.component + ' · ' + step.roleLabel));
    pane.append(node('p', [step.timestamp, step.level, 'строка ' + step.lineNumber].filter(Boolean).join(' · ')));
    if (step.linkReason) {
      const reason = node('div', undefined, 'relation');
      reason.append(node('span', step.role === 'root_cause' ? 'Основание вывода' : 'Основание связи'), node('p', step.linkReason));
      pane.append(reason);
    }
    if (step.symptomLabels?.length) pane.append(node('p', step.symptomLabels.join(' · ')));
    if (step.raw || step.message) pane.append(node('pre', step.raw || step.message, 'raw-block'));
    pane.append(sourceLink(step.lineNumber));
  }

  function criterionCard(number, title, extra) {
    const card = node('section', undefined, 'analysis-card');
    const head = node('div', undefined, 'criterion-head');
    const heading = node('h3', undefined, 'criterion-num');
    if (number) {
      const badge = node('span', number, 'badge-num');
      badge.setAttribute('aria-hidden', 'true');
      heading.append(badge);
    }
    heading.append(title);
    head.append(heading);
    if (extra) head.append(extra);
    card.append(head);
    return card;
  }

  function renderAnalyticalReport(result) {
    const summary = $('analysis-summary');
    const chain = $('analysis-chain');
    const stats = result.meta.stats;
    const levels = stats.levelCounts || {};
    const banner = node('div', undefined, 'analysis-card status-banner ' + result.status);
    const heading = node('h2', result.summary || result.statusLabel, 'status-title');
    heading.id = 'analysis-title';
    const meta = node('div', undefined, 'status-meta');
    const values = [
      ['Файл', result.meta.fileName], ['Строк', units.format(stats.nonEmptyLines)],
      ['ERROR', (levels.ERROR || 0) + (levels.FATAL || 0)], ['WARN', levels.WARN || 0],
      ['Время', units.format(result.meta.analysisTimeMs) + ' мс']
    ];
    for (const [label, value] of values) {
      const item = node('span');
      item.append(label + ': ', node('strong', value));
      meta.append(item);
    }
    const actions = node('div', undefined, 'status-actions');
    actions.append(button('Отчёт .md', () => exportFile('md')), button('JSON', () => exportFile('json')));
    banner.append(node('span', result.statusLabel, 'status-pill'), heading, meta, actions);
    summary.replaceChildren(banner);
    chain.replaceChildren();

    const cause = result.status === 'root_cause_found' ? result.rootCause : null;
    if (cause) {
      const reason = criterionCard(1, 'Вероятная причина', node('span', cause.category, 'analysis-chip'));
      reason.append(node('p', cause.title, 'big-value'), node('p', cause.details, 'analysis-muted'));
      const confidence = node('div', undefined, 'confidence-label');
      confidence.append(node('span', 'Уверенность'), node('strong', result.confidence + '%'));
      const bar = node('progress', undefined, 'confidence-track');
      bar.max = 100;
      bar.value = result.confidence;
      bar.setAttribute('aria-label', 'Уверенность');
      reason.append(confidence, bar);
      if (result.recommendations[0]) {
        const advice = node('p', undefined, 'rec-box');
        advice.append(node('strong', 'Рекомендация: '), result.recommendations[0]);
        reason.append(advice);
      }

      const source = criterionCard(2, 'Компонент-источник', button('Строка #' + cause.lineNumber, () => goToLog(cause.lineNumber), 'button analysis-chip'));
      source.append(node('span', result.component?.name || 'Не указан', 'component-chip'));
      source.append(node('p', result.component?.inferred ? 'Определён по содержимому записи лога.' : 'Исходный компонент, инициировавший цепочку.', 'analysis-muted'));
      source.append(node('p', 'Затронутые компоненты', 'analysis-muted downstream-label'));
      const downstream = node('div', undefined, 'downstream-list');
      for (const name of result.component?.affectedDownstream || []) downstream.append(node('span', name, 'analysis-chip'));
      if (!downstream.children.length) downstream.append(node('span', 'Другие компоненты не затронуты', 'analysis-muted'));
      source.append(downstream);
      const criteria = node('div', undefined, 'criteria-grid');
      criteria.append(reason, source);
      summary.append(criteria);
    } else {
      const context = node('div', undefined, 'analysis-card');
      context.append(node('h3', result.statusLabel));
      const explanation = result.insufficientReason || result.causalExplanation || result.rootCause?.details || result.summary;
      if (explanation) context.append(node('p', explanation, 'analysis-muted'));
      summary.append(context);
    }

    if (result.causalChain.length) {
      const explanation = criterionCard(3, 'Причинно-следственная связь', node('span', 'Шагов: ' + result.causalChain.length, 'analysis-chip'));
      if (result.causalExplanation) explanation.append(node('p', result.causalExplanation));
      if (result.antiNaiveComparison?.summary) {
        const comparison = node('p', undefined, 'anti-naive-box');
        if (result.antiNaiveComparison.differsFromLastError) comparison.append(node('strong', 'Не по последней ошибке: '));
        comparison.append(result.antiNaiveComparison.summary);
        explanation.append(comparison);
      }

      const graphCard = node('section', undefined, 'analysis-card');
      const graphHead = node('div', undefined, 'analysis-graph-head');
      const label = node('div');
      const title = node('h3', 'Схема причинно-следственной цепочки');
      title.id = 'analysis-chain-title';
      label.append(title, node('p', 'Клик по узлу переходит к строке лога', 'analysis-muted'));
      const exports = node('div', undefined, 'status-actions');
      exports.append(button('SVG (тёмный)', () => exportFile('dark')), button('SVG (светлый)', () => exportFile('light'), 'button primary'));
      graphHead.append(label, exports);
      const graph = node('div', undefined, 'analysis-graph');
      graph.id = 'analysis-graph';
      graph.tabIndex = 0;
      graph.setAttribute('role', 'region');
      graph.setAttribute('aria-label', 'Прокручиваемая схема событий');
      graphCard.append(graphHead, graph);
      chain.append(explanation, graphCard);
      renderAnalyticalGraph();
    }

    const details = result.causalChain.length ? chain : summary;
    if (result.evidenceLines.length) {
      const evidence = criterionCard(cause ? 4 : null, cause ? 'Подтверждающие строки' : 'Строки файла', node('span', 'Клик прокрутит к строке', 'analysis-muted'));
      const list = node('div', undefined, 'analysis-evidence');
      for (const event of result.evidenceLines) {
        const line = button('', () => goToLog(event.lineNumber), 'evidence-item');
        line.dataset.role = event.role;
        line.append(node('strong', '#' + event.lineNumber, 'ev-line'), node('span', event.roleLabel, 'ev-role'), node('code', event.raw || '', 'ev-raw'));
        list.append(line);
      }
      evidence.append(list);
      details.append(evidence);
    }

    if (cause && result.scoreBreakdown) {
      const score = node('details', undefined, 'analysis-card explain-details');
      score.append(node('summary', 'Детали скоринга (почему выбрана строка #' + cause.lineNumber + ')'));
      const labels = {
        originPattern: 'Паттерн', downstreamImpact: 'Каскад', severity: 'Уровень',
        chronology: 'Хронология', symptomPenalty: 'Штраф симптома', incomingPenalty: 'Входящая связь'
      };
      const pills = node('div', undefined, 'score-pills');
      for (const [key, label] of Object.entries(labels)) {
        const points = result.scoreBreakdown[key];
        if (!Number.isFinite(points)) continue;
        const pill = node('span', undefined, 'analysis-chip');
        pill.append(label + ': ', node('strong', (points > 0 ? '+' : '') + points));
        pills.append(pill);
      }
      score.append(pills);
      if (result.alternatives?.length) {
        score.append(node('p', 'Отклонённые кандидаты', 'analysis-muted'));
        const candidates = node('ul');
        for (const alt of result.alternatives) {
          const item = node('li');
          const line = button('Строка #' + alt.lineNumber, () => goToLog(alt.lineNumber), 'text-button');
          item.append(line, ' (' + alt.component + ', балл ' + alt.score + (alt.isPureSymptom ? ', симптом' : '') + '): ' + alt.message);
          candidates.append(item);
        }
        score.append(candidates);
      }
      details.append(score);
    }
  }

  function renderAnalyticalGraph() {
    const graph = $('analysis-graph');
    if (!graph) return;
    const steps = state.display.causalChain;
    const theme = state.settings.theme ? 'dark' : 'light';
    const left = graph.scrollLeft;
    const focusedLine = graph.contains(document.activeElement) ? document.activeElement.dataset.line : null;
    graph.innerHTML = engine.Graph.buildSvgMarkup(steps, { theme });
    graph.querySelector('svg').setAttribute('role', 'group');
    all('.rca-svg-node', graph).forEach((item, index) => {
      const step = steps[index];
      item.setAttribute('role', 'button');
      item.setAttribute('tabindex', '0');
      item.setAttribute('aria-label', step.roleLabel + ', ' + step.component + ', строка ' + step.lineNumber);
      item.addEventListener('click', () => goToLog(step.lineNumber));
      item.addEventListener('keydown', event => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        goToLog(step.lineNumber);
      });
      if (item.dataset.line === focusedLine) item.focus({ preventScroll: true });
    });
    graph.scrollLeft = left;
  }

  function renderInvestigation() {
    const result = state.display;
    $('journal-file').textContent = result.meta.fileName;
    renderSummary(result);
    renderGraph(result);
    if (state.settings.mode === 'analytical') {
      renderAnalyticalReport(result);
      const keyFilter = logFilters.find(control => control.dataset.logFilter === 'evidence');
      keyFilter.textContent = 'Ключевые (' + result.evidenceLines.length + ')';
    }
    const evidence = node('ul', undefined, 'evidence-list');
    for (const event of result.evidenceLines) {
      const item = node('li');
      const link = button('Строка ' + event.lineNumber + ' · ' + event.roleLabel, () => goToLog(event.lineNumber), '');
      link.append(node('code', event.raw || ''));
      item.append(link);
      evidence.append(item);
    }
    $('evidence').parentElement.hidden = !result.evidenceLines.length;
    $('evidence').replaceChildren(...(result.evidenceLines.length ? [evidence] : []));
    $('advice').replaceChildren(...result.recommendations.map((text) => node('li', text)));
    $('advice-empty').hidden = result.recommendations.length > 0;
    all('[data-export]').forEach((control) => {
      if (control.dataset.export === 'light' || control.dataset.export === 'dark') control.disabled = !result.causalChain.length;
    });
  }

  const mast = document.querySelector('.mast');
  const homeScenes = all('#home > .scene');
  const investigationScenes = all('#investigation .workspace > .scene');
  const chapterLinks = all('#dots a');
  const clampProgress = value => Math.min(1, Math.max(0, value));
  const easeProgress = value => value * value * (3 - 2 * value);

  function updateSceneNavigation() {
    const home = !$('home').hidden;
    const sections = (home ? homeScenes : investigationScenes).filter(section => !section.hidden);
    const top = mast.offsetHeight;
    const height = Math.max(1, innerHeight - top);
    const entries = sections.map(section => ({ section, box: section.getBoundingClientRect() }));
    let current = entries[0];
    for (const entry of entries) {
      if (entry.box.top <= top + height * .32) current = entry;
      if (motion()) {
        const offset = clampProgress((entry.box.top - top) / height);
        entry.section.style.setProperty('--arrival', (offset * offset * Math.min(height * .11, 76) * state.settings.intensity / 100).toFixed(2) + 'px');
      }
    }
    const reader = !home && (current.section.id === 'logs' || current.section.id === 'recommendations');
    document.body.classList.toggle('reading', reader);
    $('dots').hidden = home || !state.settings.navigation;
    for (const link of chapterLinks) {
      link.hidden = $(link.hash.slice(1)).hidden;
      if (link.hash === '#' + current.section.id) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    }
    updateReplay(top);

    const phase = home ? (state.busy ? 'analysis' : 'idle') : state.display.status;
    document.body.dataset.phase = phase;
    let x = innerWidth * .76, y = top + height * .48, radius = Math.min(innerWidth * .17, height * .27);
    let travel = 0, opacity = 1;
    if (home) {
      travel = clampProgress((top - entries[0].box.top) / height);
      const metrics = entries.find(entry => entry.section.id === 'metrics');
      opacity = (1 - .78 * easeProgress(travel)) * (1 - clampProgress((innerHeight - metrics.box.top) / height));
    } else {
      const anchor = $('root-preview').querySelector('.nucleus, .open-field');
      if (anchor) {
        const bounds = anchor.getBoundingClientRect();
        x = bounds.left + bounds.width / 2;
        y = bounds.top + bounds.height / 2;
        radius = bounds.width * .49;
      }
      const next = entries[1];
      const cross = easeProgress(clampProgress((innerHeight - next.box.top) / height));
      const target = state.graph?.anchor;
      if (cross > 0 && cross < 1 && target && !$('graph-scroller').hidden && motion()) {
        const scroller = $('graph-scroller');
        const plot = scroller.getBoundingClientRect();
        let end = target.getBoundingClientRect();
        if (end.right < plot.left || end.left > plot.right) {
          scroller.scrollLeft += end.left + end.width / 2 - plot.left - plot.width / 2;
          end = target.getBoundingClientRect();
        }
        x += (end.left + end.width / 2 - x) * cross;
        y += (end.top + end.height / 2 - y) * cross - Math.sin(Math.PI * cross) * height * .055;
        radius += (Math.max(3, end.width / 2) - radius) * cross;
        opacity = 1 - clampProgress((cross - .89) / .11);
      } else {
        opacity = 1 - cross;
      }
      $('root-preview').style.setProperty('--release', String(1 - cross));
    }
    flow.view({ phase, travel, x, y, radius, opacity });
  }

  function navigateTo(section, { instant = false, focus = true, record = true, eventIndex = null } = {}) {
    const home = Boolean(section.closest('#home'));
    const changed = $('home').hidden === home;
    if (record && state.busy) beginRequest();
    $('home').hidden = !home;
    $('investigation').hidden = home;
    $('new-file').hidden = home;
    $('export').hidden = home;
    $('resume').hidden = !home || !state.result;
    $('dots').hidden = home || !state.settings.navigation;
    if (record && location.hash !== '#' + section.id) {
      history.pushState(null, '', '#' + section.id);
    }
    if (eventIndex !== null && section.classList.contains('replay-mode')) {
      navigateEvent(eventIndex);
    } else {
      section.scrollIntoView({ block: 'start', behavior: changed || instant || !motion() ? 'instant' : 'smooth' });
      if (eventIndex !== null) selectEvent(eventIndex);
    }
    if (focus) section.focus({ preventScroll: true });
    updateSceneNavigation();
  }

  function restoreRoute() {
    const id = location.hash.slice(1);
    let target = [...homeScenes, ...investigationScenes].find(section => section.id === id);
    if (!target || target.hidden || (target.closest('#investigation') && !state.result)) {
      target = $('upload');
      if (id && id !== 'main') history.replaceState(null, '', '#upload');
    }
    if (state.busy) beginRequest();
    navigateTo(target, { record: false, instant: true, focus: Boolean(id) });
  }

  function showHome(section = $('upload')) { navigateTo(section); }
  function showInvestigation() { navigateTo($('result')); }

  function goToLog(line) {
    if (!journal.go(Number(line))) {
      $('log-count').textContent = 'Укажите номер строки от 1 до ' + journal.lineCount + '.';
      return;
    }
    $('line').value = line;
    navigateTo($('logs'), { focus: false });
    $('journal').focus({ preventScroll: true });
  }

  function setFeedback(text) {
    $('upload-feedback').textContent = text;
  }

  function afterPaint() {
    return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }

  let cancelWorker = null;
  function beginRequest() {
    state.request++;
    cancelWorker?.();
    setBusy(false);
    setFeedback('');
    return state.request;
  }

  function setBusy(busy) {
    state.busy = busy;
    $('drop').setAttribute('aria-busy', String(busy));
    updateSceneNavigation();
  }

  async function runEngine(raw, name, request) {
    // A file:// launch uses the same engine directly when a local Worker cannot import scripts.
    if (raw.length > 250000 && location.protocol !== 'file:' && typeof Worker !== 'undefined') {
      const result = await new Promise(resolve => {
        let worker;
        try { worker = new Worker('js/analysis-worker.js'); } catch { resolve(null); return; }
        const finish = value => {
          worker.onmessage = null;
          worker.onerror = null;
          worker.terminate();
          if (cancelWorker === cancel) cancelWorker = null;
          resolve(value);
        };
        const cancel = () => finish(null);
        cancelWorker = cancel;
        worker.onmessage = event => finish(event.data);
        worker.onerror = event => { event.preventDefault(); finish(null); };
        worker.postMessage({ raw, name });
      });
      if (result || request !== state.request) return result;
    }
    if (raw.length > 250000 && !document.hidden) await afterPaint();
    if (request !== state.request) return null;
    return engine.Analyzer.analyzeLog(raw, { fileName: name });
  }

  async function analyze(raw, name, request = beginRequest()) {
    if (request !== state.request) return;
    if (!engine?.Analyzer?.analyzeLog) {
      setFeedback('Движок не загрузился. Откройте индекс новой версии из папки проекта Log_i.');
      return;
    }
    setBusy(true);
    setFeedback('Анализируем ' + name + '…');
    try {
      const result = await runEngine(raw, name, request);
      if (request !== state.request || !result) return;
      state.busy = false;
      state.result = result;
      state.display = project(result);
      state.zoom = 1;
      initializeSelection();
      renderInvestigation();
      showInvestigation();
      journal.setSource(raw, state.display, state.display.rootCause?.lineNumber || 0);
      $('line').max = journal.lineCount || 1;
      $('line').value = '';
      $('paste').hidden = true;
      $('toggle-paste').setAttribute('aria-expanded', 'false');
      setUploadOpen(false);
      rotateUploadPrompt();
      setFeedback('');
    } catch (error) {
      console.error(error);
      if (request === state.request) setFeedback('Не удалось проанализировать журнал. Проверьте содержимое или выберите другой файл.');
    } finally {
      if (request === state.request) setBusy(false);
    }
  }

  async function readFile(file) {
    if (!file) return;
    const request = beginRequest();
    if (!/\.(?:log|txt)$/i.test(file.name)) {
      setFeedback('Неподдерживаемый формат. Выберите текстовый файл .log или .txt.');
      return;
    }
    if (file.size > sizeLimit) {
      setFeedback('Размер файла превышает 10 МБ.');
      return;
    }
    setBusy(true);
    setFeedback('Читаем ' + file.name + '…');
    let bytes;
    try {
      bytes = await file.arrayBuffer();
    } catch {
      if (request === state.request) {
        setBusy(false);
        setFeedback('Не удалось прочитать файл. Попробуйте выбрать его снова.');
      }
      return;
    }
    if (request !== state.request) return;
    let raw;
    try {
      raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      setBusy(false);
      setFeedback('Файл должен быть сохранён в кодировке UTF‑8.');
      return;
    }
    if (raw.includes('\0')) {
      setBusy(false);
      setFeedback('Файл содержит двоичные данные. Выберите текстовый журнал.');
      return;
    }
    await analyze(raw, file.name, request);
  }

  function download(name, text, mime) {
    const link = node('a');
    const url = URL.createObjectURL(new Blob([text], { type: mime + ';charset=utf-8' }));
    link.href = url;
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function markdownText(text) {
    return String(text || '').replace(/[\\`*_{}\[\]<>#!|~]/g, '\\$&');
  }

  function markdownReport(result) {
    const lines = [
      '# LogPulse RCA',
      '',
      'Файл: ' + markdownText(result.meta.fileName),
      'Статус: ' + markdownText(result.statusLabel),
      'Уверенность движка: ' + result.confidence + '%',
      'Порог отображения: ' + state.settings.threshold + '%',
      'Время анализа: ' + result.meta.analysisTimeMs + ' мс',
      '',
      '## Вывод',
      '',
      markdownText(result.summary)
    ];
    if (result.insufficientReason) lines.push('', markdownText(result.insufficientReason));
    if (result.status === 'root_cause_found' && result.rootCause) {
      lines.push('', 'Компонент-источник: ' + markdownText(result.component?.name), '', '## Причинно-следственная связь', '', markdownText(result.causalExplanation));
      if (result.antiNaiveComparison?.summary) lines.push('', markdownText(result.antiNaiveComparison.summary));
    }
    if (result.evidenceLines.length) {
      lines.push('', '## Подтверждающие строки');
      for (const event of result.evidenceLines) {
        const raw = String(event.raw || ' ');
        const longest = (raw.match(/`+/g) || []).reduce((max, run) => Math.max(max, run.length), 2);
        const fence = '`'.repeat(longest + 1);
        lines.push('', 'Строка ' + event.lineNumber + ' · ' + markdownText(event.roleLabel), '', fence, raw, fence);
      }
    }
    if (result.recommendations.length) lines.push('', '## Рекомендации', '', ...result.recommendations.map((value) => '- ' + markdownText(value)));
    return lines.join('\n') + '\n';
  }

  function exportFile(format) {
    const { result, display } = state;
    if (!result) return;
    const name = result.meta.fileName.replace(/\.[^.]+$/, '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_') || 'logpulse';
    if (format === 'json') {
      const report = { ...result };
      delete report.parsedEntries;
      report.presentation = { status: display.status, statusLabel: display.statusLabel, confidenceThreshold: state.settings.threshold, insufficientReason: display.insufficientReason };
      download(name + '_report.json', JSON.stringify(report, null, 2), 'application/json');
    } else if (format === 'md') {
      download(name + '_report.md', markdownReport(display), 'text/markdown');
    } else if (display.causalChain.length) {
      const svg = engine.Graph.buildSvgMarkup(display.causalChain, { theme: format });
      download(name + '_' + format + '.svg', svg, 'image/svg+xml');
    }
    $('export').open = false;
  }

  function runBenchmark() {
    const output = $('benchmark-output');
    if (!engine?.Benchmark?.runBenchmark || !engine?.Samples?.DEMO_CASES) {
      output.textContent = 'Эталонные сценарии не загрузились.';
      return;
    }
    try {
      const { summary, results } = engine.Benchmark.runBenchmark();
      output.replaceChildren(reportFacts([
        ['Кейсы пройдены', summary.passedCases + ' / ' + summary.totalCases],
        ['По статусу', summary.statusAccuracyPct + '%'],
        ['По компоненту', summary.componentAccuracyPct + '%'],
        ['По строке', summary.lineAccuracyPct + '%'],
        ['Отличие от последней ошибки', summary.antiNaiveSuccessPct + '%'],
        ['Среднее время', units.format(summary.avgLatencyMs) + ' мс']
      ]));
      const table = node('table');
      const head = table.createTHead().insertRow();
      for (const label of ['Кейс', 'Ожидание', 'Факт', 'Компонент', 'Строка', 'Уверенность', 'Время', 'Итог', 'Действие']) {
        const cell = node('th', label);
        cell.scope = 'col';
        head.append(cell);
      }
      const body = table.createTBody();
      for (const result of results) {
        const row = body.insertRow();
        row.insertCell().append(node('strong', result.fileName), node('small', result.title));
        [
          statusNames[result.expectedStatus] || result.expectedStatus,
          statusNames[result.actualStatus] || result.actualStatus,
          result.actualComponent, result.actualLine, result.confidence + '%',
          units.format(result.timeMs) + ' мс', result.passed ? 'Пройден' : 'Ошибка'
        ].forEach((value) => { row.insertCell().textContent = value; });
        const sample = engine.Samples.DEMO_CASES.find((item) => item.id === result.id);
        if (sample) row.insertCell().append(button('Открыть', () => analyze(sample.content, sample.fileName)));
      }
      const scroll = node('div', undefined, 'table-scroll');
      scroll.tabIndex = 0;
      scroll.setAttribute('aria-label', 'Результаты по сценариям');
      scroll.append(table);
      output.append(scroll);
      $('run-benchmark').textContent = 'Обновить проверку';
    } catch (error) {
      console.error(error);
      output.textContent = 'Не удалось выполнить проверку.';
    }
  }

  $('choose').addEventListener('click', () => $('file').click());
  $('new-file').addEventListener('click', () => { showHome(); $('file').click(); });
  $('resume').addEventListener('click', showInvestigation);
  $('file').addEventListener('change', () => {
    const file = $('file').files[0];
    $('file').value = '';
    readFile(file);
  });
  const drop = $('drop');
  const uploadTrigger = $('upload-trigger');
  const uploadActions = $('upload-actions');
  let fileOverUpload = false;
  let hover = false;
  function setUploadOpen(open) {
    drop.classList.toggle('open', open);
    uploadActions.inert = !open || drop.classList.contains('drag');
    uploadTrigger.setAttribute('aria-expanded', open);
  }
  drop.addEventListener('pointerenter', (event) => {
    if (event.pointerType === 'touch') return;
    hover = true;
    if (!fileOverUpload) setUploadOpen(true);
  });
  drop.addEventListener('pointerleave', (event) => {
    if (event.pointerType === 'touch') return;
    hover = false;
    if (!uploadActions.contains(document.activeElement)) setUploadOpen(false);
  });
  uploadTrigger.addEventListener('click', () => {
    setUploadOpen(true);
    $('toggle-paste').focus();
  });
  uploadActions.addEventListener('focusout', (event) => {
    if (!hover && !drop.contains(event.relatedTarget)) setUploadOpen(false);
  });
  drop.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    uploadTrigger.focus();
    setUploadOpen(false);
  });
  document.addEventListener('pointerdown', (event) => {
    if (!drop.contains(event.target) && !hover) setUploadOpen(false);
  });
  const isFileDrag = event => Array.from(event.dataTransfer?.types || []).includes('Files');

  function insideFileTarget(event) {
    if ($('home').hidden) return false;
    const button = drop.getBoundingClientRect();
    const hero = $('upload').getBoundingClientRect();
    const extraX = Math.min(innerWidth * .19, 180);
    const extraY = Math.min(innerHeight * .15, 110);
    return event.clientX >= button.left - extraX && event.clientX <= button.right + extraX &&
      event.clientY >= Math.max(hero.top, button.top - extraY) &&
      event.clientY <= Math.min(hero.bottom, button.bottom + extraY);
  }

  function setFileOverUpload(active) {
    if (active === fileOverUpload) return;
    fileOverUpload = active;
    drop.classList.toggle('drag', active);
    setUploadOpen(!active && hover);
  }

  document.addEventListener('dragover', (event) => {
    if (!isFileDrag(event)) return;
    event.preventDefault();
    const accepted = insideFileTarget(event);
    setFileOverUpload(accepted);
    event.dataTransfer.dropEffect = accepted ? 'copy' : 'none';
  });
  document.addEventListener('dragleave', (event) => {
    if (!event.relatedTarget) setFileOverUpload(false);
  });
  document.addEventListener('dragend', () => setFileOverUpload(false));
  document.addEventListener('drop', (event) => {
    if (!isFileDrag(event)) return;
    event.preventDefault();
    setFileOverUpload(false);
    if (!insideFileTarget(event)) return;
    if (event.dataTransfer.files.length > 1) setFeedback('Выберите один файл для анализа.');
    else readFile(event.dataTransfer.files[0]);
  });
  $('toggle-paste').addEventListener('click', () => {
    const form = $('paste');
    form.hidden = !form.hidden;
    $('toggle-paste').setAttribute('aria-expanded', !form.hidden);
    if (!form.hidden) $('source').focus();
  });
  $('paste').addEventListener('submit', (event) => {
    event.preventDefault();
    const raw = $('source').value;
    const request = beginRequest();
    if (new Blob([raw]).size > sizeLimit) setFeedback('Вставленный текст превышает 10 МБ.');
    else if (raw.includes('\0')) setFeedback('Текст содержит двоичные данные.');
    else analyze(raw, 'pasted_log.txt', request);
  });
  function openDemo() {
    const sample = engine?.Samples?.DEMO_CASES?.find((item) => item.expected.status === 'root_cause_found');
    if (sample) analyze(sample.content, sample.fileName);
    else setFeedback('Примеры не загрузились.');
  }
  $('try-demo').addEventListener('click', openDemo);
  $('hero-demo').addEventListener('click', openDemo);
  for (const control of logFilters) {
    control.addEventListener('click', () => {
      $('filter').value = control.dataset.logFilter;
      $('filter').dispatchEvent(new Event('change'));
    });
  }
  $('jump').addEventListener('submit', (event) => { event.preventDefault(); goToLog($('line').valueAsNumber); });
  $('run-benchmark').addEventListener('click', runBenchmark);
  all('[data-export]').forEach((control) => control.addEventListener('click', () => exportFile(control.dataset.export)));
  all('[data-view]').forEach((control) => control.addEventListener('click', () => { state.view = control.dataset.view; applyGraphView(); }));
  all('[data-zoom]').forEach((control) => control.addEventListener('click', () => {
    const direction = control.dataset.zoom;
    state.zoom = direction === 'reset' ? 1 : Math.max(.55, Math.min(1.85, state.zoom + (direction === 'in' ? .15 : -.15)));
    applyGraphView();
  }));

  $('open-settings').addEventListener('click', () => {
    $('menu-links').hidden = true;
    $('settings').hidden = false;
    $('back-settings').focus();
  });
  function showMenuLinks() {
    $('menu-links').hidden = false;
    $('settings').hidden = true;
  }
  $('back-settings').addEventListener('click', () => {
    showMenuLinks();
    $('open-settings').focus();
  });
  const menu = $('menu');
  menu.querySelector('summary').addEventListener('click', () => {
    if (!menu.open) showMenuLinks();
  });
  menu.addEventListener('toggle', () => {
    if (!menu.open) showMenuLinks();
  });
  $('settings').addEventListener('input', ({ target }) => {
    if (!Object.hasOwn(defaults, target.name)) return;
    const value = target.type === 'checkbox' ? target.checked : target.type === 'range' ? Number(target.value) : target.value;
    setSettings({ [target.name]: value });
  });
  $('settings').addEventListener('reset', (event) => { event.preventDefault(); setSettings(defaults); });
  $('settings').addEventListener('submit', (event) => event.preventDefault());
  document.querySelector('.skip').addEventListener('click', event => {
    event.preventDefault();
    const current = $('dots').querySelector('[aria-current]')?.hash.slice(1);
    navigateTo($('home').hidden ? $(current || 'result') : $('upload'), { record: false, instant: true });
  });
  all('[data-home]').forEach((link) => link.addEventListener('click', (event) => {
    event.preventDefault();
    $('menu').open = false;
    showHome(link.hash === '#main' ? $('upload') : $(link.hash.slice(1)));
  }));
  for (const dropdown of [$('menu'), $('export')]) {
    dropdown.addEventListener('toggle', () => {
      if (dropdown.open) (dropdown === $('menu') ? $('export') : $('menu')).open = false;
    });
    document.addEventListener('click', (event) => {
      if (dropdown.open && !dropdown.contains(event.target)) dropdown.open = false;
    });
    dropdown.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        dropdown.open = false;
        dropdown.querySelector('summary').focus();
      }
    });
  }
  all('#dots a, [data-scene-link]').forEach((link) => link.addEventListener('click', (event) => {
    event.preventDefault();
    navigateTo($(link.hash.slice(1)));
  }));
  let dotFrame = 0;
  function scheduleScene() {
    if (!dotFrame) dotFrame = requestAnimationFrame(() => { dotFrame = 0; updateSceneNavigation(); });
  }
  window.addEventListener('scroll', scheduleScene, { passive: true });
  window.addEventListener('resize', updateSceneNavigation);
  compactReplay.addEventListener('change', () => {
    if (state.result) applyGraphView();
    updateSceneNavigation();
  });
  $('graph-scroller').addEventListener('scroll', scheduleScene, { passive: true });
  const sceneObserver = new IntersectionObserver((entries) => {
    for (const entry of entries) entry.target.classList.toggle('scene-visible', entry.isIntersecting);
  }, { rootMargin: '0px 0px -18% 0px' });
  all('.scene').forEach((scene) => sceneObserver.observe(scene));

  const measureMast = new ResizeObserver(() => {
    document.documentElement.style.setProperty('--mast-height', mast.offsetHeight + 'px');
    updateSceneNavigation();
  });
  measureMast.observe(mast);
  const layoutObserver = new ResizeObserver(scheduleScene);
  for (const item of [...homeScenes, ...investigationScenes, $('root-preview')]) layoutObserver.observe(item);
  window.addEventListener('hashchange', restoreRoute);

  reduce.addEventListener('change', applySettings);
  rotateUploadPrompt();
  applySettings();
  restoreRoute();
})();
