/*
 * Platonus gradebook parser.
 *
 * Two layers:
 *   1. readTableDom(table)  -> plain "matrix" (texts + gray flag), DOM-only, no logic.
 *   2. structure(matrix)    -> subjects with typed marks. Pure function, testable in Node.
 *
 * The extension only READS the page. Nothing here changes Platonus data.
 */
(function (root) {
  'use strict';
  const PGP = (root.PGP = root.PGP || {});

  // "Not considered" cells: n.c. (EN), н.п. (RU), е.а. (KZ). Platonus also paints them #BBBBBB.
  const NC_TOKENS = new Set(['nc', 'нп', 'еа']);
  // Absence letters. RU: Н / НБ, KZ: Ж / ЖОҚ, EN: A / ABS. Latin "H" is a common typo for Cyrillic "Н".
  const ABSENCE_TOKENS = new Set([
    'н', 'нб', 'н/б', 'н/я', 'ня', 'ж', 'жоқ', 'жк', 'жқ',
    'a', 'ab', 'abs', 'absent', 'nb', 'n/b', 'h',
  ]);
  // "Not permitted to exam" in the three languages.
  const NOT_PERMITTED_RE = /not\s*permitted|недоп|не\s*допущ|жіберілмеген|жіберілмеді/i;

  function norm(t) {
    return String(t == null ? '' : t).replace(/ /g, ' ').trim().toLowerCase();
  }

  function parseNum(t) {
    const s = norm(t).replace(',', '.');
    return /^-?\d+(\.\d+)?$/.test(s) ? parseFloat(s) : null;
  }

  /** Classify one lesson/control cell. */
  function classifyMark(text, gray) {
    const t = norm(text);
    const bare = t.replace(/[.\s]/g, '');
    if (gray || NC_TOKENS.has(bare)) return { kind: 'nc' };
    if (t === '') return { kind: 'empty' };
    const n = parseNum(t);
    if (n !== null) return { kind: 'num', value: n };
    if (ABSENCE_TOKENS.has(t) || ABSENCE_TOKENS.has(bare)) return { kind: 'absent', value: 0, raw: String(text).trim() };
    return { kind: 'other', raw: String(text).trim() };
  }

  // ---------- DOM layer ----------

  /** Find the gradebook table on the page. */
  function findGradebookTable(doc) {
    const direct = doc.querySelector('table.table-compact-2x');
    if (direct && /[ТT][КK]\s*1/.test(direct.rows[0] ? direct.rows[0].textContent : '')) return direct;
    for (const t of doc.querySelectorAll('table')) {
      const head = t.rows[0] ? t.rows[0].textContent : '';
      if (/[ТT][КK]\s*1/.test(head) && /[РP][КK]\s*1/.test(head)) return t;
    }
    return null;
  }

  /** Cell text without anything this extension added (the forecast badge in the subject cell). */
  function cellText(cell) {
    let text = '';
    const walk = (node) => {
      for (const n of node.childNodes) {
        if (n.nodeType === 3) text += n.nodeValue;
        else if (n.nodeType === 1 && !(n.classList && n.classList.contains('pgp-badge'))) walk(n);
      }
    };
    walk(cell);
    return text.replace(/\s+/g, ' ').trim();
  }

  function isGray(cell) {
    const style = (cell.getAttribute('style') || '') + ' ' + (cell.getAttribute('bgcolor') || '');
    return /#?bbbbbb/i.test(style);
  }

  /**
   * Expand rowspan/colspan into a full grid.
   * Returns { headerRows, labels[], rows[][] of {t, g, k} } and a key->element map.
   * k is the key of the origin cell, so cells sharing a rowspan share k.
   */
  function readTableDom(table) {
    const grid = [];
    const elements = new Map();
    [...table.rows].forEach((row, r) => {
      grid[r] = grid[r] || [];
      let c = 0;
      for (const cell of row.cells) {
        while (grid[r][c]) c++;
        const rs = Math.max(1, cell.rowSpan || 1);
        const cs = Math.max(1, cell.colSpan || 1);
        const key = r + ':' + c;
        elements.set(key, cell);
        const entry = { t: cellText(cell), g: isGray(cell), k: key };
        for (let i = 0; i < rs; i++) {
          grid[r + i] = grid[r + i] || [];
          for (let j = 0; j < cs; j++) grid[r + i][c + j] = entry;
        }
        c += cs;
      }
    });
    let headerRows = 1;
    for (const cell of table.rows[0].cells) headerRows = Math.max(headerRows, cell.rowSpan || 1);
    // Column labels: top header text, but use the lower header row when the top cell is split (Total: % / letter).
    const width = Math.max(...grid.map((r) => r.length));
    const labels = [];
    for (let c = 0; c < width; c++) {
      const top = grid[0][c];
      const bottom = grid[headerRows - 1] && grid[headerRows - 1][c];
      labels.push(bottom && bottom !== top ? top.t + ' / ' + bottom.t : top ? top.t : '');
    }
    return { matrix: { labels, rows: grid.slice(headerRows) }, elements, headerRows };
  }

  // ---------- pure layer ----------

  const ROLE_PATTERNS = [
    ['admission', /rating access|admission|допуск|жіберу\s*рейтинг/i],
    ['total', /total mark|итоговая оценка|қорытынды баға/i],
    ['exam', /final control|итоговый контроль|қорытынды бақылау|exam|экзамен/i],
    ['coursework', /course\s*work|курсов|курст/i],
    ['practice', /practice|практик/i],
    ['research', /research|исследоват|ғылыми/i],
  ];

  /** Work out what each column means from the header labels (language-independent anchors). */
  function mapColumns(labels) {
    const cols = { subject: 0, group: 1, tutor: 2, weeks: [], tk: {}, tkAll: {}, rk: {}, r: {} };
    let half = 1;
    let lastAnchor = -1;
    labels.forEach((raw, i) => {
      if (i < 3) return;
      const label = raw.replace(/\s+/g, ' ').trim();
      let m;
      if (/^\d+$/.test(label)) {
        cols.weeks.push({ col: i, week: parseInt(label, 10), half });
      } else if ((m = label.match(/^[ТT][КK]\s*(\d)\s*(ОБЩ|ЖАЛПЫ|TOTAL|ALL)/i))) {
        cols.tkAll[m[1]] = i; lastAnchor = i;
      } else if ((m = label.match(/^[ТT][КK]\s*(\d)$/i))) {
        cols.tk[m[1]] = i; lastAnchor = i;
      } else if ((m = label.match(/^[РP][КK]\s*(\d)$/i))) {
        cols.rk[m[1]] = i; lastAnchor = i;
      } else if ((m = label.match(/^[РP]\s*(\d)$/i))) {
        cols.r[m[1]] = i; lastAnchor = i; half = parseInt(m[1], 10) + 1;
      }
    });
    // Trailing summary columns, after the last Р anchor.
    const used = new Set();
    for (let i = lastAnchor + 1; i < labels.length; i++) {
      for (const [role, re] of ROLE_PATTERNS) {
        if (used.has(role) && role !== 'total') continue;
        if (re.test(labels[i])) {
          if (role === 'total') {
            if (cols.totalPct == null) cols.totalPct = i;
            else if (cols.letter == null) cols.letter = i;
          } else {
            cols[role] = i;
          }
          used.add(role);
          break;
        }
      }
    }
    // Positional fallbacks (the layout seen on Platonus v6).
    const n = labels.length;
    if (cols.letter == null) cols.letter = n - 1;
    if (cols.totalPct == null) cols.totalPct = n - 2;
    if (cols.exam == null) cols.exam = n - 3;
    if (cols.admission == null) cols.admission = n - 4;
    return cols;
  }

  /** Lesson-group type from a group code like "PRMP 112172-15-Lab". */
  function groupType(code) {
    const suffix = String(code || '').split('-').pop().trim().toLowerCase();
    if (/^(l|lec|лек|д)$/.test(suffix)) return 'L';
    if (/^(srsp|срсп|соөж|sro|срс)$/.test(suffix)) return 'S';
    if (/^(sp|пп|ип)$/.test(suffix)) return 'SP';
    if (suffix === '') return 'P';
    return 'P'; // Lab, P, Sem, Pr, ... practical classes
  }

  /**
   * Turn a matrix into subjects.
   * subject = { key, name, rowIndex, groups: [{code, type, lessons: [{week, half, col, row, mark}], tk: {1,2}}], agg: {...}, cellKeys }
   */
  function structure(matrix) {
    const cols = mapColumns(matrix.labels);
    const subjects = [];
    const byKey = new Map();
    matrix.rows.forEach((row, r) => {
      const subjCell = row[cols.subject];
      if (!subjCell || !subjCell.t) return;
      let s = byKey.get(subjCell.k);
      if (!s) {
        const num = (c) => (c != null && row[c] ? parseNum(row[c].t) : null);
        const txt = (c) => (c != null && row[c] ? row[c].t : '');
        const key = (c) => (c != null && row[c] ? row[c].k : null);
        s = {
          key: subjCell.k,
          name: subjCell.t,
          rowIndex: r,
          groups: [],
          agg: {
            tkAll1: num(cols.tkAll[1]), rk1: num(cols.rk[1]), r1: num(cols.r[1]),
            tkAll2: num(cols.tkAll[2]), rk2: num(cols.rk[2]), r2: num(cols.r[2]),
            coursework: num(cols.coursework), practice: num(cols.practice), research: num(cols.research),
            admission: num(cols.admission), exam: num(cols.exam),
            totalPct: num(cols.totalPct), letter: txt(cols.letter),
            examText: txt(cols.exam),
            courseworkText: txt(cols.coursework),
          },
          cellKeys: {
            subject: subjCell.k,
            rk1: key(cols.rk[1]), r1: key(cols.r[1]), rk2: key(cols.rk[2]), r2: key(cols.r[2]),
            admission: key(cols.admission), exam: key(cols.exam), coursework: key(cols.coursework),
            totalPct: key(cols.totalPct), letter: key(cols.letter),
          },
        };
        s.agg.notPermitted = NOT_PERMITTED_RE.test(s.agg.examText) || NOT_PERMITTED_RE.test(s.agg.courseworkText);
        s.agg.notPermittedIn = NOT_PERMITTED_RE.test(s.agg.examText) ? 'exam' : NOT_PERMITTED_RE.test(s.agg.courseworkText) ? 'coursework' : null;
        byKey.set(subjCell.k, s);
        subjects.push(s);
      }
      const code = row[cols.group] ? row[cols.group].t : '';
      const g = { code, type: groupType(code), lessons: [], tk: {} };
      for (const w of cols.weeks) {
        const cell = row[w.col];
        if (!cell) continue;
        g.lessons.push({ week: w.week, half: w.half, key: cell.k, mark: classifyMark(cell.t, cell.g) });
      }
      for (const h of ['1', '2']) {
        const c = cols.tk[h];
        g.tk[h] = c != null && row[c] ? parseNum(row[c].t) : null;
      }
      if (code || g.lessons.some((l) => l.mark.kind !== 'empty')) s.groups.push(g);
    });
    return { cols, subjects };
  }

  /** Detect the UI language from the header text. */
  function detectLang(labels) {
    const first = (labels[0] || '').toLowerCase();
    if (/дисциплин|предмет/.test(first)) return 'ru';
    if (/пән/.test(first)) return 'kk';
    if (/subject|discipline/.test(first)) return 'en';
    const head = labels.slice(0, 3).join(' ');
    if (/[әғқңөұүһі]/i.test(head)) return 'kk';
    if (/[а-яё]{4,}/i.test(head)) return 'ru';
    return 'en';
  }

  Object.assign(PGP, {
    classifyMark, parseNum, findGradebookTable, readTableDom, cellText, mapColumns, structure,
    groupType, detectLang, NOT_PERMITTED_RE,
  });
  if (typeof module !== 'undefined' && module.exports) module.exports = PGP;
})(typeof globalThis !== 'undefined' ? globalThis : this);
