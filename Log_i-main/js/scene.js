(() => {
  'use strict';
  const ns = 'http://www.w3.org/2000/svg';
  const root = window.LogPulseV2 = window.LogPulseV2 || {};
  const signs = '01ABCDEF{}[]:./<>+—×#;=';
  const clamp = (n, min, max) => Math.min(max, Math.max(min, n));

  // One set of threads is projected into the ribbon, the nucleus and the two open outcomes.
  // Positions are kept in viewport space so a new decision can interrupt an earlier morph.
  root.createFlow = function (canvas) {
    const ctx = canvas.getContext('2d');
    if (!ctx) return { update() {}, view() {} };
    const tau = Math.PI * 2;
    const tile = 24;
    const atlas = document.createElement('canvas');
    atlas.width = signs.length * tile;
    atlas.height = tile * 2;
    const brush = atlas.getContext('2d');
    brush.font = '17px monospace';
    brush.textAlign = 'center';
    brush.textBaseline = 'middle';
    ['#e1f4ec', '#8dc8b6'].forEach((color, row) => {
      brush.fillStyle = color;
      Array.from(signs).forEach((symbol, i) => brush.fillText(symbol, i * tile + 12, row * tile + 12));
    });

    let width = 0, height = 0, dpr = 1, compact = false;
    let field = [], columns = 0, bands = 0;
    let frame = 0, lastTime = 0, time = 0, morph = null;
    let settings = { visible: true, motion: true, pointer: true, intensity: .72 };
    let view = { phase: 'idle', travel: 0, opacity: 1, x: 0, y: 0, radius: 0 };
    let painted = false;
    const pointer = { x: 0, y: 0, strength: 0 };
    const lens = { ...pointer };

    function request() {
      if (!frame && !document.hidden && settings.visible && view.opacity > .002) frame = requestAnimationFrame(draw);
    }

    function resize() {
      const w = canvas.clientWidth, h = canvas.clientHeight;
      if (!w || !h) return;
      const nextDpr = Math.min(devicePixelRatio || 1, w < 640 ? 1.5 : 1.75);
      if (w === width && h === height && dpr === nextDpr) return;
      compact = w < 701;
      width = w;
      height = h;
      dpr = nextDpr;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const nextCols = compact ? 59 : 83;
      if (nextCols !== columns) {
        columns = nextCols;
        bands = compact ? 17 : 25;
        field = Array.from({ length: columns * bands }, (_, i) => {
          const u = (i % columns) / (columns - 1);
          const band = 2 * Math.floor(i / columns) / (bands - 1) - 1;
          const seed = Math.sin(i * 127.1 + 74.3) * 43758.5453;
          const noise = seed - Math.floor(seed);
          return { u, band, noise, glyph: Math.floor(noise * signs.length) * tile,
            angle: noise * tau, x: 0, y: 0, alpha: 0, size: 0 };
        });
      }
      morph = null;
      painted = false;
      request();
    }

    function setView(next) {
      if (next.phase !== view.phase) {
        morph = settings.motion && settings.visible && painted && view.opacity > .02
          ? { start: performance.now(), duration: next.phase === 'root_cause_found' ? 610 : 430,
              from: field.map(p => [p.x, p.y, p.size, p.alpha]) }
          : null;
      }
      view = next;
      canvas.style.opacity = String(next.opacity);
      if (next.opacity <= .002) {
        cancelAnimationFrame(frame);
        frame = 0;
        painted = false;
        morph = null;
      } else request();
    }

    function update(config) {
      settings = config;
      canvas.hidden = !config.visible;
      if (!config.motion || !config.visible) {
        cancelAnimationFrame(frame);
        frame = 0;
        morph = null;
        lens.strength = 0;
      }
      if (!config.visible) painted = false;
      resize();
      request();
    }

    function draw(now) {
      frame = 0;
      if (!settings.visible || document.hidden || !width || view.opacity <= .002) return;
      const dt = lastTime ? Math.min((now - lastTime) / 1000, .05) : 0;
      lastTime = now;
      if (settings.motion) time += dt * settings.intensity;
      const t = settings.motion ? time : 0;
      const power = settings.pointer && settings.motion ? pointer.strength * settings.intensity : 0;
      const follow = 1 - Math.exp(-dt * 20);
      lens.x += (pointer.x - lens.x) * follow;
      lens.y += (pointer.y - lens.y) * follow;
      lens.strength += (power - lens.strength) * follow;
      const { phase, travel, radius } = view;
      const orbit = phase === 'root_cause_found';
      const quiet = phase === 'no_failure';
      const scatter = phase === 'insufficient_data';
      const scan = phase === 'analysis';
      const flight = settings.motion ? travel * settings.intensity : 0;
      const sheet = Math.min(width * (compact ? .42 : .235), height * .44);
      const lensRadius = clamp(sheet * .64, 70, 165);
      const blend = morph ? clamp((now - morph.start) / morph.duration, 0, 1) : 1;
      const ease = blend * blend * (3 - 2 * blend);
      ctx.clearRect(0, 0, width, height);

      // Section coordinates are shared by all strands in a cross-section.
      const slices = [];
      for (let j = 0; j < columns; j++) {
        const u = j / (columns - 1);
        const sweep = u * tau - .62 + .18 * Math.sin(t * .21) + flight * .85;
        const twist = u * 7.3 - .9 + .32 * Math.sin(t * .25) + flight * 1.5 + (scan ? .42 : 0);
        const longitude = u * tau + t * .115;
        slices.push({
          x: width * ((compact ? .86 : .754) + (.5 - u) * .19 + Math.sin(sweep) * (compact ? .105 : .128) + flight * .19),
          y: height * (-.22 + u * 1.45 - flight * .29),
          a: Math.cos(twist), b: Math.sin(twist),
          sin: Math.sin(longitude), cos: Math.cos(longitude),
          wave: Math.sin(u * tau * 1.3 + .28 * t),
          light: .5 + .5 * Math.cos(twist - .4),
          scan: scan ? Math.pow(Math.max(0, Math.cos(u * 9.5 - t * 5)), 6) : 0
        });
      }
      for (let i = 0; i < field.length; i++) {
        const p = field[i], s = slices[i % columns];
        const b = p.band, u = p.u;
        let x, y, depth;
        if (orbit) {
          const lat = b * 1.46;
          const cosLat = Math.cos(lat), sinLat = Math.sin(lat);
          const shellX = cosLat * s.cos, z = cosLat * s.sin;
          const sy = sinLat * .90 + z * .33;
          const size = radius * (1 + z * .11);
          x = view.x + (shellX * .88 + sy * .48) * size;
          y = view.y + (sy * .88 - shellX * .48) * size;
          depth = .5 + z * .5;
        } else if (quiet || scatter) {
          const rx = radius * (compact ? 1.7 : 2);
          x = view.x + (u - .5) * rx * 2;
          y = view.y + (s.wave * .16 + b * .095 + Math.sin(u * 3 - 1) * -.23) * radius;
          if (scatter) {
            const distance = radius * (.15 + p.noise * .75);
            x += Math.cos(p.angle + t * .05) * distance;
            y += Math.sin(p.angle + u) * distance + b * radius * .35;
          }
          depth = quiet ? .60 - Math.abs(b) * .40 : p.noise * .66;
        } else {
          const bend = sheet * (1 + flight * .42) * (scan ? .79 : 1);
          x = s.x + bend * (b * s.a + (b * b - .28) * .26 * s.b);
          y = s.y + bend * (b * s.b * .64 + (b * b - .25) * .24);
          depth = clamp(.46 + b * s.b * .41 + s.light * .13, 0, 1);
        }
        let glass = 0;
        if (lens.strength > .005) {
          const dx = x - lens.x, dy = y - lens.y;
          const d = (dx * dx + dy * dy) / (lensRadius * lensRadius);
          if (d < 5) {
            glass = Math.exp(-d * 1.55) * lens.strength;
            // Shear along the surface. The centre never pushes glyphs away.
            x += (dy * .28 + lensRadius * .10 * (depth - .4)) * glass;
            y -= dx * .19 * glass;
          }
        }
        const glint = Math.pow(depth, 2.4);
        let alpha = (.15 + glint * .83 + s.scan * .26) * (.58 + p.noise * .42);
        if (quiet || scatter) alpha *= Math.sin(u * Math.PI) * (quiet ? .90 : .72);
        let size = orbit ? clamp(radius * .068, 1, 13) * (.55 + depth * .80) : (compact ? 4.8 : 6) + depth * 6.1;
        size *= 1 + glass * .22;
        if (morph) {
          const from = morph.from[i];
          const arc = Math.sin(Math.PI * ease);
          x = from[0] + (x - from[0]) * ease + (y - from[1]) * arc * .12;
          y = from[1] + (y - from[1]) * ease - (x - from[0]) * arc * .08;
          size = from[2] + (size - from[2]) * ease;
          alpha = from[3] + (alpha - from[3]) * ease;
        }
        p.x = x; p.y = y; p.size = size; p.alpha = clamp(alpha, 0, 1);
      }

      if (orbit && radius > 8) {
        const light = ctx.createRadialGradient(view.x - radius * .4, view.y - radius * .44, 0, view.x, view.y, radius);
        light.addColorStop(0, '#c2ebdb35');
        light.addColorStop(.58, '#86b8a522');
        light.addColorStop(.90, '#b9f1d818');
        light.addColorStop(1, '#93d2ba00');
        ctx.globalAlpha = ease;
        ctx.fillStyle = light;
        ctx.fillRect(view.x - radius, view.y - radius, radius * 2, radius * 2);
      } else if (!orbit && !scatter && !quiet) {
        // A grazing light reveals the fold; its edge and its printed glyphs share the same coordinates.
        const mid = Math.floor(bands / 2) * columns;
        for (let j = 0; j < columns - 1; j++) {
          const s = slices[j];
          for (let face = 0; face < 2; face++) {
            const start = face * mid + j, end = start + mid;
            const sheen = Math.pow(Math.max(0, .5 + (face ? .5 : -.5) * s.b), 4);
            ctx.globalAlpha = (.035 + sheen * .29 + s.scan * .08) * ease;
            ctx.fillStyle = face ? '#b7decf' : '#9eb6af';
            ctx.beginPath();
            ctx.moveTo(field[start].x, field[start].y);
            ctx.lineTo(field[start + 1].x, field[start + 1].y);
            ctx.lineTo(field[end + 1].x, field[end + 1].y);
            ctx.lineTo(field[end].x, field[end].y);
            ctx.closePath();
            ctx.fill();
          }
        }
      }

      // Each thread has one stroke. Open, unresolved evidence never acquires a closed silhouette.
      if (!scatter) {
        for (let k = 0; k < bands; k++) {
          const start = k * columns;
          ctx.beginPath();
          ctx.moveTo(field[start].x, field[start].y);
          for (let j = 1; j < columns; j++) ctx.lineTo(field[start + j].x, field[start + j].y);
          ctx.strokeStyle = k % 5 === 0 ? '#e2fff0' : '#93c8b7';
          ctx.globalAlpha = (k % 5 === 0 ? .43 : .17) * (quiet ? .48 : 1) * (morph ? ease : 1);
          ctx.lineWidth = k % 5 === 0 ? 1.05 : .67;
          ctx.stroke();
        }
      }
      for (const p of field) {
        if (p.x < -12 || p.x > width + 12 || p.y < -12 || p.y > height + 12 || p.alpha < .025) continue;
        ctx.globalAlpha = p.alpha;
        ctx.drawImage(atlas, p.glyph, p.noise > .70 ? tile : 0, tile, tile,
          p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
      }
      ctx.globalAlpha = 1;
      if (blend >= 1) morph = null;
      painted = true;
      if (settings.motion) request();
    }

    document.addEventListener('pointermove', (event) => {
      if (!settings.pointer || !settings.motion || event.pointerType === 'touch') return;
      if (!pointer.strength) { lens.x = event.clientX; lens.y = event.clientY; }
      pointer.x = event.clientX; pointer.y = event.clientY; pointer.strength = 1;
      request();
    }, { passive: true });
    function leave() { pointer.strength = 0; }
    document.documentElement.addEventListener('pointerleave', leave);
    window.addEventListener('blur', leave);
    new ResizeObserver(resize).observe(canvas);
    document.addEventListener('visibilitychange', () => {
      cancelAnimationFrame(frame);
      frame = 0;
      lastTime = 0;
      if (document.hidden) leave();
      else request();
    });
    return { update, view: setView };
  };

  function svgElement(tag, attributes = {}, value) {
    const element = document.createElementNS(ns, tag);
    Object.entries(attributes).forEach(([name, text]) => element.setAttribute(name, text));
    if (value !== undefined) element.textContent = value;
    return element;
  }

  function shorten(value, limit) {
    const text = String(value || '');
    return text.length > limit ? text.slice(0, limit - 1) + '…' : text;
  }

  root.makeGraph = function (steps, { light = false, onSelect } = {}) {
    const margin = 87, spacing = 178;
    const width = Math.max(310, margin * 2 + (steps.length - 1) * spacing);
    const height = 220;
    const ink = light ? '#191a17' : '#f5f5f0';
    const muted = light ? '#52544d' : '#c4c6bc';
    const background = light ? '#f8f8f6' : '#1b1c1a';
    const svg = svgElement('svg', { width, height, viewBox: '0 0 ' + width + ' ' + height, role: onSelect ? 'group' : 'img', 'aria-label': 'Причинно-следственная цепочка' });
    if (!onSelect) svg.append(svgElement('rect', { width, height, fill: background }));
    const coords = steps.map((step, index) => ({
      x: margin + index * spacing,
      y: step.role === 'root_cause' ? 119 : 94 + Math.sin(index * 2.45 + .6) * 47,
      radius: step.role === 'root_cause' ? 23 : 12
    }));
    const edges = [], signals = [], nodes = [];
    let anchor = null;
    coords.forEach(({ x, y, radius }, index) => {
      if (!index) return;
      const prev = coords[index - 1];
      const x1 = prev.x + prev.radius;
      const x2 = x - radius;
      const handle = (x2 - x1) * .54;
      const curve = `M${x1} ${prev.y} C${x1 + handle} ${prev.y - 19} ${x2 - handle} ${y + 22} ${x2 - 4} ${y}`;
      const path = svgElement('path', { class: 'graph-edge', d: curve, fill: 'none', stroke: muted, 'stroke-width': 1.4 });
      const tip = svgElement('path', { d: `M${x2 - 10} ${y - 4} L${x2 - 3} ${y} ${x2 - 10} ${y + 4}`, fill: 'none', stroke: muted, 'stroke-width': 1.4 });
      svg.append(path);
      if (onSelect) {
        const signal = svgElement('path', {
          class: 'edge-signal', d: curve, pathLength: 100, fill: 'none',
          stroke: ink, 'stroke-width': 3, 'stroke-linecap': 'round', 'aria-hidden': 'true'
        });
        svg.append(signal);
        signals.push(signal);
      }
      svg.append(tip);
      edges.push(path);
    });
    coords.forEach(({ x, y, radius }, index) => {
      const step = steps[index];
      const cause = step.role === 'root_cause';
      const attrs = { transform: 'translate(' + x + ' ' + y + ')', 'data-line': step.lineNumber };
      if (onSelect) Object.assign(attrs, { class: 'graph-node', tabindex: 0, role: 'button', 'aria-pressed': false, 'aria-label': step.roleLabel + ', ' + step.component + ', строка ' + step.lineNumber });
      const node = svgElement('g', attrs);
      const circle = svgElement('circle', { class: 'node-body', r: radius, fill: background, stroke: ink, 'stroke-width': cause ? 1.7 : 1.1 });
      node.append(circle, svgElement('title', {}, step.message || step.raw || ''));
      if (cause) node.append(svgElement('circle', { r: radius - 5, fill: 'none', stroke: muted, 'stroke-width': 1 }));
      const center = svgElement('circle', { r: cause ? 4.7 : 2.7, fill: ink, 'pointer-events': 'none' });
      node.append(center);
      if (cause) anchor = center;
      const label = svgElement('text', { y: radius + 16, fill: ink, 'font-family': 'system-ui, sans-serif', 'font-size': 12, 'font-weight': cause ? 700 : 550, 'text-anchor': 'middle' }, shorten(step.component, 23));
      const number = svgElement('text', { y: radius + 31, fill: muted, 'font-family': 'monospace', 'font-size': 10, 'text-anchor': 'middle' }, '#' + step.lineNumber + '  ' + (step.level || ''));
      node.append(label, number);
      if (onSelect) {
        node.addEventListener('click', () => onSelect(index));
        node.addEventListener('keydown', (event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            onSelect(index);
          }
          if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
            event.preventDefault();
            nodes[clamp(index + (event.key === 'ArrowRight' ? 1 : -1), 0, steps.length - 1)]?.focus();
          }
        });
      }
      nodes.push(node);
      svg.append(node);
    });
    const playhead = onSelect ? svgElement('circle', {
      class: 'graph-playhead', r: 4.5, fill: ink, stroke: background, 'stroke-width': 1.6,
      'aria-hidden': 'true', visibility: 'hidden'
    }) : null;
    if (playhead) svg.append(playhead);
    const lengths = playhead ? edges.map((edge) => edge.getTotalLength()) : [];
    let lastTrace = null;

    return {
      svg, width, height, anchor,
      trace(position) {
        if (!playhead) return null;
        if (position === null) {
          playhead.setAttribute('visibility', 'hidden');
          signals.forEach((signal) => { signal.style.removeProperty('stroke-dasharray'); });
          lastTrace = null;
          return null;
        }
        const index = Math.floor(position);
        const progress = position - index;
        if (lastTrace !== position) {
          for (let i = 0; i < signals.length; i++) {
            const amount = clamp(position - i, 0, 1) * 100;
            signals[i].style.strokeDasharray = amount + ' 100';
          }
          lastTrace = position;
        }
        let point = coords[index];
        const edge = edges[index];
        if (progress && edge) {
          if (progress < .12) {
            const start = edge.getPointAtLength(0);
            point = { x: point.x + (start.x - point.x) * progress / .12, y: point.y };
          } else if (progress > .88) {
            const end = edge.getPointAtLength(lengths[index]);
            const next = coords[index + 1];
            const blend = (progress - .88) / .12;
            point = { x: end.x + (next.x - end.x) * blend, y: next.y };
          } else {
            point = edge.getPointAtLength(lengths[index] * (progress - .12) / .76);
          }
        }
        playhead.setAttribute('visibility', 'visible');
        playhead.setAttribute('cx', point.x);
        playhead.setAttribute('cy', point.y);
        return point.x;
      },
      select(index) {
        nodes.forEach((node, i) => node.setAttribute('aria-pressed', i === index));
        edges.forEach((edge, i) => edge.classList.toggle('connected', i === index || i === index - 1));
      }
    };
  };
})();
