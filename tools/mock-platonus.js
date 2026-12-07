/*
 * Local mock of the Platonus gradebook page, for developing the extension without touching the real site.
 * Built from the anonymized fixture, with the same table layout (rowspans, gray n.c. cells, GET year/term form).
 *
 *   node tools/mock-platonus.js            -> http://localhost:8787/current_progress_gradebook_student
 *   ?lang=en|ru|kk   interface language
 *   ?demo=1          inject absences (Н/Ж/A), a failing mark, an unknown mark and a gap, to see the highlights
 *
 * The extension scripts are loaded as page scripts with a small chrome.storage shim.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { readLines } = require('../tests/fixture.js');

const ROOT = path.join(__dirname, '..');
const PORT = Number(process.env.PORT || 8787);
const L = {
  en: { head: ['Subject', 'Study group', 'Tutor'], tail: ['The grade for course work', 'Practice training', 'Research', 'Rating access', 'Final control', 'Total mark'], pct: '%', alpha: 'Alphabetic', nc: 'n.c.', np: 'not permitted', year: 'ACADEMIC YEAR', term: 'TERM' },
  ru: { head: ['Дисциплина', 'Учебный поток', 'Преподаватель'], tail: ['Оценка за курсовую работу', 'Практика', 'Исследоват. работа', 'Рейтинг допуска', 'Итоговый контроль', 'Итоговая оценка'], pct: '%', alpha: 'Буквенная', nc: 'н.п.', np: 'недоп.', year: 'УЧЕБНЫЙ ГОД', term: 'СЕМЕСТР' },
  kk: { head: ['Пән', 'Оқу ағымы', 'Оқытушы'], tail: ['Курсттық жұмыс үшін баға', 'Практика', 'Ғылыми-зерттеу жұмысы', 'Емтиханға жіберу рейтингі', 'Қорытынды бақылау', 'Қорытынды баға'], pct: '%', alpha: 'Әріптік', nc: 'е.а.', np: 'жіберілмеген', year: 'ОҚУ ЖЫЛЫ', term: 'СЕМЕСТР' },
};
const NAMES = {
  S24: 'Subject A', S25: 'Subject B', S26: 'Subject C', S27: 'Subject D', S28: 'Subject E', S29: 'Subject F',
};
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function demoPatch(subj, gi, h1, h2) {
  h1 = h1.slice(); h2 = h2.slice();
  if (subj === 'S24' && gi === 0) { h1[1] = 'Н'; h1[2] = '45'; }
  if (subj === 'S24' && gi === 2) { h1[3] = '65'; }
  if (subj === 'S26' && gi === 1) { h2[2] = 'Ж'; h2[3] = 'Ж'; }
  if (subj === 'S29' && gi === 2) { h2[0] = 'A'; h2[2] = '_'; h2[4] = '??'; }
  return [h1, h2];
}

function page(year, term, lang, demo) {
  const T = L[lang] || L.en;
  const key = `${year}-${term}`;
  const lines = readLines().filter((l) => l.startsWith(key + '|'));
  let rows = '';
  for (const line of lines) {
    const [, subj, groupsTxt, aggTxt] = line.split('|');
    const agg = aggTxt.split(',').map((v) => (v === 'not permitted' ? T.np : v));
    const groups = groupsTxt.split(';');
    const n = groups.length;
    groups.forEach((gTxt, gi) => {
      const [type, marks, tk] = gTxt.split(':');
      let [h1, h2] = marks.split('/').map((h) => h.split(','));
      if (demo && key === '2026-1') [h1, h2] = demoPatch(subj, gi, h1, h2);
      const [tk1, tk2] = tk.split('/');
      const cell = (v) => (v === 'x' ? `<td style="background-color: #BBBBBB">${T.nc}</td>` : `<td style="background-color: white">${v === '_' ? '' : esc(v)}</td>`);
      const shared = (v) => (gi === 0 ? `<td rowspan="${n}">${esc(v || '')}</td>` : '');
      rows += '<tr>'
        + (gi === 0 ? `<td rowspan="${n}">${esc(NAMES[subj] || 'Subject ' + subj.slice(1))}</td>` : '')
        + `<td>CODE 1121${gi}2-${gi + 4}-${type}</td><td>Tutor ${gi + 1}</td>`
        + h1.map(cell).join('') + `<td>${tk1 || ''}</td>` + shared(agg[0]) + shared(agg[1]) + shared(agg[2])
        + h2.map(cell).join('') + `<td>${tk2 || ''}</td>` + shared(agg[3]) + shared(agg[4]) + shared(agg[5])
        + [6, 7, 8, 9, 10, 11, 12].map((i) => shared(agg[i])).join('')
        + '</tr>';
    });
  }
  const weeks = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => `<td rowspan="2" class="tableHeaderClass">${a + i}</td>`).join('');
  const h = (t) => `<td rowspan="2" class="tableHeaderClass">${t}</td>`;
  const header = '<tr>' + T.head.map(h).join('') + weeks(1, 7) + ['ТК1', 'ТК1 ОБЩ.', 'РК1', 'Р1'].map(h).join('')
    + weeks(8, 15) + ['ТК2', 'ТК2 ОБЩ.', 'РК2', 'Р2'].map(h).join('') + T.tail.slice(0, 5).map(h).join('')
    + `<td colspan="2" class="tableHeaderClass">${T.tail[5]}</td></tr><tr><td>${T.pct}</td><td>${T.alpha}</td></tr>`;
  const opt = (v, t, sel) => `<option value="${v}"${sel ? ' selected' : ''}>${t}</option>`;
  const extra = new URLSearchParams({ lang, ...(demo ? { demo: '1' } : {}) });
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Platonus (mock)</title>
<style>body{font:13px system-ui,Segoe UI,Arial;margin:16px;background:#f5f5f9;color:#384551}
.card{background:#fff;padding:16px;border-radius:8px}
table.table-compact-2x{border-collapse:collapse;font-size:11px}
table.table-compact-2x td{border:1px solid #ddd;padding:4px 5px;text-align:center}
.mock{background:#fff3bf;padding:6px 10px;border-radius:6px;margin-bottom:10px;display:inline-block}</style></head>
<body><div class="mock">Local mock of the Platonus gradebook (anonymized data) — for extension development only.</div>
<div class="card"><form action="/current_progress_gradebook_student" method="get">
<input type="hidden" name="studentID" value="12345">
${[...extra].map(([k, v]) => `<input type="hidden" name="${k}" value="${v}">`).join('')}
<label>${T.year} <select name="year" onchange="this.form.submit()">${opt(2024, '2024 - 2025', year === '2024')}${opt(2025, '2025 - 2026', year === '2025')}${opt(2026, '2026 - 2027', year === '2026')}</select></label>
<label>${T.term} <select name="term" onchange="this.form.submit()">${opt(1, '1', term === '1')}${opt(2, '2', term === '2')}</select></label>
</form><br>
<div class="table-responsive"><table class="table table-compact-2x bordered">${header}${rows}</table></div>
<br><table><tr><td style="background-color: #BBBBBB;width: 60px;"></td><td>- ${T.nc}</td></tr></table></div>
<script>
// chrome.storage shim (the real extension uses chrome.storage.local)
window.chrome = window.chrome || {};
(function(){ const mem = {}; const listeners = [];
  chrome.storage = { local: {
    get: async (k) => ({ [k]: mem[k] }),
    set: async (o) => { const changes = {}; for (const k in o) { changes[k] = { newValue: o[k] }; mem[k] = o[k]; } listeners.forEach((f) => f(changes, 'local')); },
  }, onChanged: { addListener: (f) => listeners.push(f) } };
})();
</script>
<link rel="stylesheet" href="/ext/src/content.css">
${['i18n', 'parser', 'model', 'danger', 'ui', 'content'].map((f) => `<script src="/ext/src/${f}.js"></script>`).join('\n')}
</body></html>`;
}

http.createServer((req, res) => {
  const u = new URL(req.url, 'http://localhost');
  if (u.pathname === '/' || u.pathname === '/current_progress_gradebook_student') {
    const year = u.searchParams.get('year') || '2026';
    const term = u.searchParams.get('term') || '1';
    const lang = u.searchParams.get('lang') || 'en';
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(page(year, term, lang, u.searchParams.get('demo') === '1'));
  }
  if (u.pathname.startsWith('/ext/')) {
    const file = path.normalize(path.join(ROOT, u.pathname.slice(5)));
    if (!file.startsWith(ROOT) || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
    const type = file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': type + '; charset=utf-8' });
    return res.end(fs.readFileSync(file));
  }
  res.writeHead(404); res.end();
}).listen(PORT, () => console.log(`Mock Platonus on http://localhost:${PORT}/current_progress_gradebook_student`));
