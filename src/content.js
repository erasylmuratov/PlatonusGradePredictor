/*
 * Entry point. Runs only on the Platonus "gradebook of current progress" page.
 *
 * Read-only by design:
 *  - reads the table already on the page;
 *  - reads past terms with the same GET request the page's own year/term selector makes;
 *  - never submits forms, never sends POST/PUT, never talks to any other server.
 */
(function () {
  'use strict';
  const PGP = globalThis.PGP;
  if (!PGP || window.__pgpStarted) return;
  window.__pgpStarted = true;

  const KEYS = { settings: 'pgp:settings', ui: 'pgp:ui', last: 'pgp:last', histPrefix: 'pgp:hist:' };
  const HIST_VERSION = 2;

  const store = {
    async get(key) {
      try { const o = await chrome.storage.local.get(key); return o[key]; } catch (e) { return undefined; }
    },
    async set(key, value) {
      try { await chrome.storage.local.set({ [key]: value }); } catch (e) { /* storage unavailable: keep working */ }
    },
  };

  function hash(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(36);
  }

  /** Strip things we do not need to keep (names, cell keys) before caching a past term. */
  function slim(subjects) {
    return subjects.map((s, i) => ({
      key: 'h' + i,
      name: 'subject-' + hash(s.name),
      groups: s.groups.map((g) => ({ type: g.type, code: '', tk: g.tk, lessons: g.lessons.map((l) => ({ week: l.week, half: l.half, mark: l.mark })) })),
      agg: s.agg,
      cellKeys: {},
    }));
  }

  /** The page's own year/term selector (a GET form). */
  function termForm() {
    const year = document.querySelector('select[name="year"]');
    const term = document.querySelector('select[name="term"]');
    if (!year || !term || !year.form) return null;
    return { form: year.form, year, term };
  }

  async function loadHistory(onProgress) {
    const tf = termForm();
    if (!tf) return [];
    const base = new URLSearchParams(new FormData(tf.form));
    const sid = base.get('studentID') || '';
    const who = hash(location.host + '|' + sid);
    const curYear = tf.year.value, curTerm = tf.term.value;
    const years = [...tf.year.options].map((o) => o.value).filter(Boolean);
    const terms = [...tf.term.options].map((o) => o.value).filter(Boolean);
    const action = new URL(tf.form.getAttribute('action') || location.pathname, location.href);
    if (action.origin !== location.origin) return []; // never leave the Platonus site

    const all = [];
    const todo = [];
    for (const y of years) for (const t of terms) {
      if (y === curYear && t === curTerm) continue;
      if (parseInt(y, 10) > parseInt(curYear, 10)) continue;
      todo.push([y, t]);
    }
    let done = 0;
    for (const [y, t] of todo) {
      const key = KEYS.histPrefix + who + ':' + y + ':' + t;
      const cached = await store.get(key);
      const fresh = cached && cached.v === HIST_VERSION && Date.now() - cached.at < (cached.complete ? 60 : 1) * 86400000;
      let subjects;
      if (fresh) {
        subjects = cached.subjects;
      } else {
        try {
          const params = new URLSearchParams(base);
          params.set('year', y);
          params.set('term', t);
          action.search = params.toString();
          const res = await fetch(action.href, { method: 'GET', credentials: 'same-origin' });
          if (!res.ok) throw new Error('HTTP ' + res.status);
          const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
          const table = PGP.findGradebookTable(doc);
          subjects = table ? slim(PGP.structure(PGP.readTableDom(table).matrix).subjects) : [];
          const complete = subjects.length > 0 && subjects.every((s) => PGP.isComplete(s) || PGP.subjectKind(s) !== 'regular');
          await store.set(key, { v: HIST_VERSION, at: Date.now(), complete, subjects });
        } catch (e) {
          subjects = cached ? cached.subjects : [];
        }
      }
      all.push(...subjects);
      onProgress && onProgress(++done, todo.length);
    }
    return all;
  }

  let state = { clearDangers: () => {}, panel: null, table: null, signature: '' };
  let runId = 0;

  /** What the table currently says (our own badges excluded). Changes when Platonus redraws it, e.g. in another language. */
  function tableSignature(table) {
    return [...table.rows].map((row) => [...row.cells].map(PGP.cellText).join('\t')).join('\n');
  }

  function clearOverlay() {
    state.clearDangers();
    state.clearDangers = () => {};
    PGP.removeBadges();
    if (state.panel) { state.panel.remove(); state.panel = null; }
  }

  async function run() {
    const id = ++runId;
    const table = PGP.findGradebookTable(document);
    if (!table) { clearOverlay(); state.table = null; state.signature = ''; return; }
    state.table = table;
    state.signature = tableSignature(table);
    const settings = Object.assign({}, PGP.DEFAULT_SETTINGS, await store.get(KEYS.settings));
    const uiState = (await store.get(KEYS.ui)) || {};
    if (id !== runId) return; // a newer run started while we waited
    clearOverlay();
    const { matrix, elements } = PGP.readTableDom(table);
    const lang = PGP.detectLang(matrix.labels);
    const S = PGP.t(lang);
    const { subjects } = PGP.structure(matrix);

    // 1. Highlights (instant, before any network).
    const dangers = PGP.findDangers(subjects, settings);
    state.clearDangers = settings.highlights ? PGP.applyDangers(dangers, elements, S, settings) : () => {};

    // 2. Forecast panel.
    if (!settings.panel) return;
    const panel = PGP.createPanel(table, S, {
      collapsed: uiState.collapsed,
      onCollapse: (c) => store.set(KEYS.ui, Object.assign({}, uiState, { collapsed: c })),
    });
    state.panel = panel;
    panel.showLoading();

    const history = await loadHistory();
    if (id !== runId) return; // the page changed while past terms were loading
    const model = PGP.trainAndValidate(history);
    const results = PGP.forecastAll(subjects, model);
    panel.render({ results, model, dangerSummary: PGP.summarize(dangers), settings });
    PGP.addBadges(results, elements, S);

    // 3. Summary for the toolbar popup (stays in this browser).
    const tf = termForm();
    await store.set(KEYS.last, {
      at: Date.now(),
      lang,
      term: tf ? tf.year.selectedOptions[0].text + ' · ' + tf.term.selectedOptions[0].text : '',
      metrics: model.metrics,
      dangers: { critical: dangers.filter((d) => d.level === 'critical').length, absences: dangers.filter((d) => d.type === 'absent').length, warning: dangers.filter((d) => d.level === 'warning').length },
      subjects: results.map((r) => ({
        name: r.subject.name,
        status: r.forecast.status,
        total: r.forecast.total ?? null,
        low: r.forecast.low ?? null,
        high: r.forecast.high ?? null,
        letter: r.forecast.letter ?? null,
        risk: r.forecast.risk ?? null,
        pFail: r.forecast.pFail ?? null,
      })),
    });
  }

  run().catch((e) => console.warn('[Platonus Forecast]', e));

  // Re-render when settings change in the popup.
  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes[KEYS.settings]) run().catch((e) => console.warn('[Platonus Forecast]', e));
    });
  } catch (e) { /* not in extension context */ }

  // Platonus can redraw the table without reloading the page (for example when the
  // interface language is switched). Read it again then, instead of keeping highlights,
  // badges and names that belong to the old table.
  let pending = null;
  new MutationObserver(() => {
    clearTimeout(pending);
    pending = setTimeout(() => {
      const table = PGP.findGradebookTable(document);
      if (table === state.table && (!table || tableSignature(table) === state.signature)) return;
      run().catch((e) => console.warn('[Platonus Forecast]', e));
    }, 400);
  }).observe(document.body, { childList: true, subtree: true, characterData: true });
})();
