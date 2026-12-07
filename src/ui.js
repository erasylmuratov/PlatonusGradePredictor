/*
 * Forecast panel shown above the gradebook table.
 * Rendered in a Shadow DOM so Platonus styles and ours never mix. Built with textContent only.
 */
(function (root) {
  'use strict';
  const PGP = (root.PGP = root.PGP || {});

  const PANEL_CSS = `
  :host { all: initial; }
  * { box-sizing: border-box; }
  .wrap {
    --ink: #1f2937; --muted: #5b6472; --line: #e3e7ee; --bg: #ffffff; --soft: #f6f8fb;
    --accent: #3b5bdb; --high: #c92a2a; --high-bg: #fff0f0; --med: #a86400; --med-bg: #fff6e0;
    --low: #2b8a3e; --low-bg: #ebfbee;
    font: 13px/1.45 "Public Sans", system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif;
    color: var(--ink); background: var(--bg); border: 1px solid var(--line); border-radius: 6px;
    margin: 0 0 16px;
  }
  header { display: flex; align-items: center; gap: 8px; padding: 12px 16px; border-bottom: 1px solid var(--line); }
  h2 { font-size: 15px; margin: 0; font-weight: 600; }
  .info { display: inline-flex; align-items: center; justify-content: center; width: 16px; height: 16px;
    border: 1px solid #b8bec9; border-radius: 50%; color: var(--muted); font: 600 10px/1 Georgia, serif;
    cursor: help; user-select: none; }
  .info:hover { color: var(--accent); border-color: var(--accent); }
  .spacer { flex: 1; }
  button.toggle { font: inherit; font-size: 12px; color: var(--accent); background: none; border: 1px solid var(--line);
    border-radius: 6px; padding: 3px 10px; cursor: pointer; }
  button.toggle:hover { background: var(--soft); }
  .body { padding: 12px 16px 14px; }
  .note { color: var(--muted); font-size: 12px; margin: 0 0 6px; max-width: 980px; }
  .focus { background: var(--soft); border-radius: 8px; padding: 10px 12px; margin: 0 0 12px; }
  .focus h3 { margin: 0 0 4px; font-size: 12.5px; font-weight: 650; }
  .focus ul { margin: 0; padding-left: 18px; }
  .focus li { margin: 2px 0; }
  .scroll { overflow-x: auto; }
  table { border-collapse: collapse; width: 100%; min-width: 760px; }
  th { text-align: left; font-size: 11.5px; font-weight: 600; color: var(--muted); padding: 6px 8px; border-bottom: 1px solid var(--line); white-space: nowrap; }
  td { padding: 7px 8px; border-bottom: 1px solid var(--line); vertical-align: middle; }
  tr:last-child td { border-bottom: 0; }
  td.num { font-variant-numeric: tabular-nums; white-space: nowrap; }
  .big { font-size: 15px; font-weight: 650; }
  .sub { color: var(--muted); font-size: 11.5px; }
  .chip { display: inline-block; font-size: 11.5px; font-weight: 600; border-radius: 999px; padding: 1px 8px; white-space: nowrap; }
  .chip.high { color: var(--high); background: var(--high-bg); }
  .chip.medium { color: var(--med); background: var(--med-bg); }
  .chip.low { color: var(--low); background: var(--low-bg); }
  .chip.final { color: var(--muted); background: var(--soft); }
  .bar { position: relative; width: 130px; height: 10px; background: var(--soft); border-radius: 5px; }
  .bar .band { position: absolute; top: 0; bottom: 0; background: #c5d0fa; border-radius: 5px; }
  .bar .mark { position: absolute; top: -3px; width: 2px; height: 16px; background: var(--accent); border-radius: 1px; }
  .bar .pass { position: absolute; top: -2px; width: 1px; height: 14px; background: var(--high); opacity: .6; }
  .flags { font-size: 12px; }
  .flags .crit { color: var(--high); font-weight: 600; }
  .flags .warn { color: var(--med); }
  .legend { display: flex; flex-wrap: wrap; gap: 6px 14px; margin: 12px 0 0; font-size: 12px; color: var(--muted); align-items: center; }
  .legend b { color: var(--ink); font-weight: 600; margin-right: 2px; }
  .sw { display: inline-block; width: 14px; height: 12px; border-radius: 3px; vertical-align: -2px; margin-right: 4px; }
  .sw.absent, .sw.critical { background: #fde2e1; box-shadow: inset 0 0 0 2px #d93025; }
  .sw.warning { background: #fff4ce; box-shadow: inset 0 0 0 2px #e8a600; }
  .sw.unknown { background: #f3e8fd; box-shadow: inset 0 0 0 2px #8e24aa; }
  .sw.gap { box-shadow: inset 0 0 0 2px #9aa0a6; background: repeating-linear-gradient(45deg, #fff 0 3px, #e8eaed 3px 6px); }
  details { margin-top: 10px; font-size: 12px; color: var(--muted); }
  summary { cursor: pointer; color: var(--accent); }
  .loading { color: var(--muted); font-size: 12.5px; padding: 4px 0; }
  .dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: var(--accent); margin-right: 6px; animation: p 1s infinite alternate; }
  @keyframes p { from { opacity: .3 } to { opacity: 1 } }
  `;

  function el(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    if (attrs) for (const [k, v] of Object.entries(attrs)) {
      if (v == null) continue;
      if (k === 'class') e.className = v;
      else if (k === 'style') e.setAttribute('style', v);
      else e.setAttribute(k, v);
    }
    for (const k of kids.flat()) if (k != null) e.append(k instanceof Node ? k : document.createTextNode(String(k)));
    return e;
  }

  function rangeBar(f) {
    const lo = 40, hi = 100;
    const pos = (v) => ((Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo)) * 100;
    return el('div', { class: 'bar', title: `${f.low}–${f.high}` },
      el('div', { class: 'pass', style: `left:${pos(50)}%` }),
      el('div', { class: 'band', style: `left:${pos(f.low)}%;width:${Math.max(2, pos(f.high) - pos(f.low))}%` }),
      el('div', { class: 'mark', style: `left:calc(${pos(f.total)}% - 1px)` }));
  }

  function shortName(name) {
    return name.length > 48 ? name.slice(0, 46) + '…' : name;
  }

  /** Build the panel host before the table. Returns an API to update it. */
  function createPanel(table, S, state) {
    document.querySelectorAll('.pgp-panel-host').forEach((n) => n.remove());
    const host = document.createElement('div');
    host.className = 'pgp-panel-host';
    const anchor = table.closest('.table-responsive') || table;
    anchor.parentNode.insertBefore(host, anchor);
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.append(el('style', null, PANEL_CSS));
    const toggle = el('button', { class: 'toggle', type: 'button' });
    // The disclaimer, model accuracy and privacy note live in a tooltip instead of on the page.
    const info = el('span', { class: 'info', tabindex: '0', 'aria-label': S.badge });
    info.textContent = 'i';
    const setInfo = (extra) => { info.title = [S.badge, S.disclaimer, extra, S.privacy].filter(Boolean).join('\n\n'); };
    setInfo();
    const body = el('div', { class: 'body' });
    const wrap = el('section', { class: 'wrap', 'aria-label': S.title },
      el('header', null, el('h2', null, S.title), info, el('span', { class: 'spacer' }), toggle),
      body);
    shadow.append(wrap);

    let collapsed = !!state.collapsed;
    const applyCollapsed = () => { body.style.display = collapsed ? 'none' : ''; toggle.textContent = collapsed ? S.expand : S.collapse; };
    toggle.addEventListener('click', () => { collapsed = !collapsed; applyCollapsed(); state.onCollapse && state.onCollapse(collapsed); });
    applyCollapsed();

    function showLoading() {
      body.replaceChildren(el('div', { class: 'loading' }, el('span', { class: 'dot' }), S.loadingHistory));
    }

    function render({ results, model, dangerSummary, settings }) {
      const kids = [];
      const m = model.metrics;
      setInfo(m && m.snapshots ? S.learnedFrom(m.subjects, '±' + m.mae.toFixed(1)) : S.noHistory);

      const active = results.filter((r) => r.forecast.status === 'forecast');
      if (!active.length) {
        kids.push(el('p', { class: 'note' }, S.currentTermDone));
      } else {
        // Where to focus
        const items = [];
        const risky = active.filter((r) => r.forecast.risk !== 'low').sort((a, b) => b.forecast.pFail - a.forecast.pFail);
        for (const r of risky.slice(0, 2)) items.push(S.focusRisk(shortName(r.subject.name), Math.round(r.forecast.pFail * 100)));
        // Subjects with absences or failing marks already in the table (even if the forecast still looks fine).
        const flagged = active
          .filter((r) => !risky.slice(0, 2).includes(r))
          .map((r) => ({ r, d: dangerSummary.get(r.subject.key) }))
          .filter((x) => x.d && x.d.critical > 0)
          .sort((a, b) => b.d.critical - a.d.critical);
        for (const { r, d } of flagged.slice(0, 2)) {
          const parts = [];
          if (d.absences) parts.push(S.absences(d.absences));
          if (d.critical - d.absences > 0) parts.push(S.failingMarks(d.critical - d.absences));
          items.push(S.focusFlags(shortName(r.subject.name), parts.join(', ')));
        }
        const climbs = active
          .map((r) => ({ r, up: r.forecast.examNeeded.find((e) => e.min > r.forecast.total && e.exam <= 100) }))
          .filter((x) => x.up)
          .sort((a, b) => a.up.exam - b.up.exam);
        if (climbs.length) {
          const c = climbs[0];
          items.push(S.focusUp(shortName(c.r.subject.name), c.up.letter, Math.ceil(c.up.exam)));
        }
        if (!risky.length && !flagged.length) items.unshift(S.focusAllGood);
        kids.push(el('div', { class: 'focus' }, el('h3', null, S.focusTitle), el('ul', null, items.map((t) => el('li', null, t)))));
      }

      // Subject table, most at risk first.
      const order = { high: 0, medium: 1, low: 2 };
      const sorted = results.slice().sort((a, b) => {
        const fa = a.forecast, fb = b.forecast;
        const ra = fa.status === 'forecast' ? order[fa.risk] : 3, rb = fb.status === 'forecast' ? order[fb.risk] : 3;
        return ra - rb || (fa.total ?? 999) - (fb.total ?? 999);
      });
      const rows = sorted.map((r) => {
        const f = r.forecast;
        const d = dangerSummary.get(r.subject.key) || { critical: 0, warning: 0, info: 0, absences: 0 };
        const flagBits = [];
        if (d.absences) flagBits.push(el('span', { class: 'crit' }, S.absences(d.absences)));
        if (d.critical - d.absences > 0) flagBits.push(el('span', { class: 'crit' }, '⚠ ' + (d.critical - d.absences)));
        if (d.warning) flagBits.push(el('span', { class: 'warn' }, '△ ' + d.warning));
        const flags = el('td', { class: 'flags' }, flagBits.length ? flagBits.flatMap((b, i) => (i ? [' · ', b] : [b])) : '—');
        const so = r.so.average != null ? r.so.average.toFixed(1) : '—';
        if (f.status === 'final') {
          return el('tr', null, el('td', null, r.subject.name), el('td', { class: 'num' }, so),
            el('td', { class: 'num big' }, String(f.total)), el('td', null, '—'), el('td', null, f.letter),
            el('td', null, el('span', { class: 'chip final' }, S.final)), el('td', null, '—'), flags);
        }
        if (f.status !== 'forecast') {
          return el('tr', null, el('td', null, r.subject.name), el('td', { class: 'num' }, so),
            el('td', { colspan: '5', class: 'sub' }, S.noData), flags);
        }
        const examTxt = f.examNeeded
          .filter((e) => f.risk !== 'low' || e.min > 50)
          .map((e) => (e.exam <= 100 ? S.examFor(e.letter, Math.ceil(e.exam)) : S.examFor(e.letter, S.examImpossible)))
          .join(' · ');
        const riskLabel = { high: S.riskHigh, medium: S.riskMedium, low: S.riskLow }[f.risk];
        return el('tr', null,
          el('td', null, r.subject.name),
          el('td', { class: 'num' }, so),
          el('td', { class: 'num' }, el('span', { class: 'big' }, '≈' + f.total), ' ', el('span', { class: 'sub' }, `(${f.low}–${f.high})`)),
          el('td', null, rangeBar(f)),
          el('td', { class: 'num' }, f.letter),
          el('td', null, el('span', { class: 'chip ' + f.risk, title: S.failChance(Math.round(f.pFail * 100)) }, riskLabel),
            el('div', { class: 'sub' }, S.failChance(f.pFail < 0.005 ? '<1' : Math.round(f.pFail * 100)))),
          el('td', { class: 'num sub' }, examTxt || '—'),
          flags);
      });
      kids.push(el('div', { class: 'scroll' }, el('table', null,
        el('thead', null, el('tr', null, [S.colSubject, S.colSoFar, S.colForecast, S.colRange, S.colLetter, S.colRisk, S.colExam, S.colFlags].map((h) => el('th', null, h)))),
        el('tbody', null, rows))));

      if (settings.highlights) {
        const fill = (s) => s.replace('{fail}', settings.failBelow).replace('{warn}', settings.warnBelow);
        kids.push(el('div', { class: 'legend' }, el('b', null, S.legendTitle + ':'),
          el('span', null, el('i', { class: 'sw absent' }), S.legendAbsent),
          el('span', null, el('i', { class: 'sw critical' }), fill(S.legendFail)),
          el('span', null, el('i', { class: 'sw warning' }), fill(S.legendLow)),
          el('span', null, el('i', { class: 'sw unknown' }), S.legendUnknown),
          settings.highlightGaps ? el('span', null, el('i', { class: 'sw gap' }), S.legendGap) : null));
      }
      kids.push(el('details', null, el('summary', null, S.howItWorks), el('p', null, S.howItWorksText)));
      body.replaceChildren(...kids);
    }

    return { host, showLoading, render, remove: () => host.remove() };
  }

  /** Small forecast badge next to each subject name in the official table. */
  function addBadges(results, elements, S) {
    document.querySelectorAll('.pgp-badge').forEach((n) => n.remove());
    for (const r of results) {
      const f = r.forecast;
      if (f.status !== 'forecast') continue;
      const cell = elements.get(r.subject.key);
      if (!cell) continue;
      const b = document.createElement('span');
      b.className = 'pgp-badge pgp-risk-' + f.risk;
      b.textContent = '≈' + f.total + ' ' + f.letter;
      b.title = S.badgeTip;
      cell.append(document.createElement('br'), b);
    }
  }

  function removeBadges() {
    document.querySelectorAll('.pgp-badge').forEach((b) => {
      const prev = b.previousSibling;
      if (prev && prev.nodeName === 'BR') prev.remove();
      b.remove();
    });
  }

  Object.assign(PGP, { createPanel, addBadges, removeBadges });
})(typeof globalThis !== 'undefined' ? globalThis : this);
