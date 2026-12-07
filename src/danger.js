/*
 * Danger detection for the grades page.
 * findDangers() is pure (testable); applyDangers() only adds CSS classes and tooltips.
 * Cell text and values are never modified.
 */
(function (root) {
  'use strict';
  const PGP = (root.PGP = root.PGP || {});

  const DEFAULT_SETTINGS = { failBelow: 50, warnBelow: 70, highlightGaps: true, highlights: true, panel: true };

  /**
   * @returns {Array<{key, level: 'critical'|'warning'|'info', type, value, subjectKey}>}
   */
  function findDangers(subjects, settings = DEFAULT_SETTINGS) {
    const fail = settings.failBelow, warn = settings.warnBelow;
    const out = [];
    const add = (s, key, level, type, value) => { if (key) out.push({ key, level, type, value, subjectKey: s.key }); };
    const grade = (s, key, v, type) => {
      if (v == null) return;
      if (v < fail) add(s, key, 'critical', type, v);
      else if (v < warn) add(s, key, 'warning', type, v);
    };

    for (const s of subjects) {
      for (const g of s.groups) {
        // Last week this group has any mark, to tell "gap" (missing past mark) from "future".
        let lastMarked = 0;
        for (const l of g.lessons) if ((l.mark.kind === 'num' || l.mark.kind === 'absent') && l.week > lastMarked) lastMarked = l.week;
        for (const l of g.lessons) {
          const m = l.mark;
          if (m.kind === 'absent') add(s, l.key, 'critical', 'absent', m.raw);
          else if (m.kind === 'other') add(s, l.key, 'warning', 'unknown', m.raw);
          else if (m.kind === 'num') {
            if (m.value < fail) add(s, l.key, 'critical', 'fail', m.value);
            else if (m.value < warn) add(s, l.key, 'warning', 'low', m.value);
          } else if (m.kind === 'empty' && settings.highlightGaps && l.week < lastMarked) {
            add(s, l.key, 'info', 'gap', null);
          }
        }
      }
      const a = s.agg, k = s.cellKeys;
      grade(s, k.rk1, a.rk1, 'rk');
      grade(s, k.rk2, a.rk2, 'rk');
      // Ratings are only meaningful once the control (RK) for that half exists.
      if (a.rk1 != null) grade(s, k.r1, a.r1, 'r');
      if (a.rk2 != null) grade(s, k.r2, a.r2, 'r');
      if (a.r1 != null && a.r2 != null && a.admission != null && a.admission < fail) add(s, k.admission, 'critical', 'r', a.admission);
      grade(s, k.exam, a.exam, 'exam');
      // "Not permitted" is shown for every subject during the term; only flag it once both ratings exist.
      if (a.notPermitted && a.r2 != null) {
        add(s, a.notPermittedIn === 'coursework' ? k.coursework : k.exam, 'critical', 'notPermitted', null);
      }
      const finished = a.exam != null || (a.totalPct != null && a.totalPct > 0);
      if (finished && /^(F|FX)$/i.test(a.letter || '')) add(s, k.letter, 'critical', 'letter', a.letter);
    }
    return out;
  }

  function summarize(dangers) {
    const bySubject = new Map();
    for (const d of dangers) {
      const e = bySubject.get(d.subjectKey) || { critical: 0, warning: 0, info: 0, absences: 0 };
      e[d.level]++;
      if (d.type === 'absent') e.absences++;
      bySubject.set(d.subjectKey, e);
    }
    return bySubject;
  }

  function tooltip(d, S, settings) {
    switch (d.type) {
      case 'absent': return S.tipAbsent;
      case 'fail': return S.tipFail(d.value, settings.failBelow);
      case 'low': return S.tipLow(d.value, settings.warnBelow);
      case 'unknown': return S.tipUnknown(d.value);
      case 'gap': return S.tipGap;
      case 'rk': return S.tipRk(d.value, d.level === 'critical' ? settings.failBelow : settings.warnBelow);
      case 'r': return S.tipR(d.value, d.level === 'critical' ? settings.failBelow : settings.warnBelow);
      case 'notPermitted': return S.tipNotPermitted;
      case 'exam': return S.tipExam(d.value, d.level === 'critical' ? settings.failBelow : settings.warnBelow);
      case 'letter': return S.tipLetter(d.value);
      default: return '';
    }
  }

  /** Add classes + tooltips. Returns a function that removes them again. */
  function applyDangers(dangers, elements, S, settings) {
    const touched = [];
    for (const d of dangers) {
      const el = elements.get(d.key);
      if (!el) continue;
      const cls = d.type === 'absent' ? 'pgp-absent'
        : d.type === 'gap' ? 'pgp-gap'
        : d.type === 'unknown' ? 'pgp-unknown'
        : d.level === 'critical' ? 'pgp-critical' : 'pgp-warning';
      el.classList.add('pgp-flag', cls);
      el.setAttribute('data-pgp-tip', tooltip(d, S, settings));
      if (!el.hasAttribute('data-pgp-orig-title')) el.setAttribute('data-pgp-orig-title', el.getAttribute('title') || '');
      el.setAttribute('title', tooltip(d, S, settings));
      touched.push(el);
    }
    return function clear() {
      for (const el of touched) {
        el.classList.remove('pgp-flag', 'pgp-absent', 'pgp-gap', 'pgp-unknown', 'pgp-critical', 'pgp-warning');
        el.removeAttribute('data-pgp-tip');
        const orig = el.getAttribute('data-pgp-orig-title');
        if (orig) el.setAttribute('title', orig); else el.removeAttribute('title');
        el.removeAttribute('data-pgp-orig-title');
      }
    };
  }

  Object.assign(PGP, { DEFAULT_SETTINGS, findDangers, summarize, applyDangers, dangerTooltip: tooltip });
  if (typeof module !== 'undefined' && module.exports) module.exports = PGP;
})(typeof globalThis !== 'undefined' ? globalThis : this);
