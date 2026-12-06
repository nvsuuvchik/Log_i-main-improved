/**
 * LogRCA — Interactive Causal Chain SVG Diagram Renderer (GTA VI Vice Minimalist Theme)
 * Зона ответственности в команде: Дима (Создатель / Frontend & Visualization)
 */
(function (global) {
  'use strict';

  const root = (global.LogRCA = global.LogRCA || {});

  const ROLE_COLORS = {
    precursor: { bg: '#202c29', border: '#879476', badgeBg: '#879476', badgeText: '#101918' },
    root_cause: { bg: '#223831', border: '#598d7a', badgeBg: '#598d7a', badgeText: '#101918' },
    propagation: { bg: '#1c2b28', border: '#758c83', badgeBg: '#758c83', badgeText: '#101918' },
    final_impact: { bg: '#2e2a24', border: '#a1836a', badgeBg: '#a1836a', badgeText: '#101918' }
  };

  function escXml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function wrapLines(text, maxChars, maxLines) {
    const words = String(text || '').split(/\s+/);
    const lines = [];
    let current = '';

    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      if (!current) {
        current = w.length > maxChars ? w.slice(0, maxChars - 1) + '…' : w;
      } else if ((current + ' ' + w).length <= maxChars) {
        current += ' ' + w;
      } else {
        lines.push(current);
        current = w.length > maxChars ? w.slice(0, maxChars - 1) + '…' : w;
        if (lines.length === maxLines - 1) break;
      }
    }
    if (current && lines.length < maxLines) {
      lines.push(current);
    }
    if (lines.length === maxLines && words.join(' ').length > lines.join(' ').length + 2) {
      lines[maxLines - 1] = lines[maxLines - 1].replace(/.{0,2}$/, '…');
    }
    return lines;
  }

  function buildSvgMarkup(chain, options) {
    if (!chain || chain.length === 0) return '';

    const theme = (options && options.theme) || 'dark';
    const isLight = theme === 'light';
    const nodeW = 212;
    const nodeH = 132;
    const gapX = 54;
    const padX = 18;
    const padY = 22;

    const totalW = padX * 2 + chain.length * nodeW + (chain.length - 1) * gapX;
    const totalH = padY * 2 + nodeH + 22;

    const bgRect = isLight
      ? '<rect x="0" y="0" width="' + totalW + '" height="' + totalH + '" rx="16" fill="#f3f4ed" />'
      : '<rect x="0" y="0" width="' + totalW + '" height="' + totalH + '" rx="16" fill="#111415" />';

    const arrowColor = isLight ? '#426d5e' : '#aabeb4';
    const textPrimary = isLight ? '#18251f' : '#edf4ed';
    const textMuted = isLight ? '#465d54' : '#aabeb4';

    const defs =
      '<defs>' +
      '<marker id="rca-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">' +
      '<path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="' + arrowColor + '" />' +
      '</marker>' +
      '</defs>';

    let edgesSvg = '';
    let nodesSvg = '';

    for (let i = 0; i < chain.length; i++) {
      const step = chain[i];
      const x = padX + i * (nodeW + gapX);
      const y = padY;
      const palette = ROLE_COLORS[step.role] || ROLE_COLORS.propagation;
      const cardFill = isLight
        ? (step.role === 'root_cause' ? '#dcebe1' : step.role === 'precursor' ? '#eef0e4' : '#e9eee8')
        : palette.bg;

      if (i < chain.length - 1) {
        const x1 = x + nodeW + 4;
        const x2 = x + nodeW + gapX - 6;
        const cy = y + nodeH / 2;
        const nextStep = chain[i + 1];
        const edgeLabel = wrapLines(nextStep.linkReason || 'каскад', 14, 2);

        edgesSvg +=
          '<line x1="' + x1 + '" y1="' + cy + '" x2="' + x2 + '" y2="' + cy + '" ' +
          'stroke="' + arrowColor + '" stroke-width="1.8" marker-end="url(#rca-arrow)" />';

        for (let el = 0; el < edgeLabel.length; el++) {
          edgesSvg +=
            '<text x="' + ((x1 + x2) / 2) + '" y="' + (cy - 12 - (edgeLabel.length - 1 - el) * 12) + '" ' +
            'text-anchor="middle" font-family="Inter, Segoe UI, sans-serif" font-size="10" fill="' + textMuted + '">' +
            escXml(edgeLabel[el]) +
            '</text>';
        }
      }

      const msgLines = wrapLines(step.message, 25, 3);
      const badgeW = Math.min(120, Math.max(76, step.roleLabel.length * 7.0 + 14));
      const strokeW = step.role === 'root_cause' ? 2.2 : 1.3;

      nodesSvg +=
        '<g class="rca-svg-node" data-line="' + step.lineNumber + '" style="cursor:pointer">' +
        '<rect x="' + x + '" y="' + y + '" width="' + nodeW + '" height="' + nodeH + '" rx="12" ' +
        'fill="' + cardFill + '" stroke="' + palette.border + '" stroke-width="' + strokeW + '" />' +
        '<rect x="' + (x + 12) + '" y="' + (y + 12) + '" width="' + badgeW + '" height="20" rx="10" fill="' + palette.badgeBg + '" />' +
        '<text x="' + (x + 12 + badgeW / 2) + '" y="' + (y + 25.5) + '" text-anchor="middle" ' +
        'font-family="Inter, Segoe UI, sans-serif" font-size="10.5" font-weight="700" fill="' + palette.badgeText + '">' +
        escXml(step.roleLabel) +
        '</text>' +
        '<text x="' + (x + nodeW - 12) + '" y="' + (y + 25.5) + '" text-anchor="end" ' +
        'font-family="JetBrains Mono, Consolas, monospace" font-size="11.5" font-weight="700" fill="' + palette.border + '">' +
        '#' + step.lineNumber +
        '</text>' +
        '<text x="' + (x + 12) + '" y="' + (y + 54) + '" ' +
        'font-family="Inter, Segoe UI, sans-serif" font-size="13.5" font-weight="700" fill="' + textPrimary + '">' +
        escXml(step.component.length > 26 ? step.component.slice(0, 25) + '…' : step.component) +
        '</text>' +
        '<text x="' + (x + 12) + '" y="' + (y + 70) + '" ' +
        'font-family="JetBrains Mono, Consolas, monospace" font-size="10" fill="' + textMuted + '">' +
        escXml(step.level + (step.timestamp ? ' · ' + step.timestamp.slice(-12) : '')) +
        '</text>';

      for (let ml = 0; ml < msgLines.length; ml++) {
        nodesSvg +=
          '<text x="' + (x + 12) + '" y="' + (y + 89 + ml * 14) + '" ' +
          'font-family="Inter, Segoe UI, sans-serif" font-size="11" fill="' + textPrimary + '" opacity="0.9">' +
          escXml(msgLines[ml]) +
          '</text>';
      }

      nodesSvg += '</g>';
    }

    return (
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + totalW + ' ' + totalH + '" ' +
      'width="' + totalW + '" height="' + totalH + '" role="img" aria-label="Схема причинно-следственной цепочки">' +
      defs + bgRect + edgesSvg + nodesSvg +
      '</svg>'
    );
  }

  function renderInto(container, chain, onSelectLine) {
    if (!container) return;
    if (!chain || chain.length === 0) {
      container.innerHTML = '<div class="empty-graph">Цепочка каскадных сбоев не сформирована для данного файла.</div>';
      return;
    }
    container.innerHTML = buildSvgMarkup(chain, { theme: 'dark' });
    const nodes = container.querySelectorAll('.rca-svg-node');
    nodes.forEach(function (node) {
      node.addEventListener('click', function () {
        const ln = parseInt(node.getAttribute('data-line'), 10);
        if (typeof onSelectLine === 'function' && !Number.isNaN(ln)) {
          onSelectLine(ln);
        }
      });
    });
  }

  root.Graph = {
    buildSvgMarkup: buildSvgMarkup,
    renderInto: renderInto
  };
})(typeof window !== 'undefined' ? window : globalThis);
