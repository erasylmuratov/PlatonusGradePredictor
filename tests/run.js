/* Node test runner (no dependencies): node tests/run.js */
const PGP = require('../src/parser.js');
require('../src/model.js');
require('../src/danger.js');
require('../src/i18n.js');
const { buildMatrices } = require('./fixture.js');

let passed = 0, failed = 0;
function check(name, cond, detail) {
  if (cond) passed++;
  else { failed++; console.log('FAIL', name, detail !== undefined ? detail : ''); }
}
const approx = (a, b, eps = 0.011) => a != null && b != null && Math.abs(a - b) <= eps;

// ---------- 1. Mark classification (all three languages) ----------
const cm = PGP.classifyMark;
for (const t of ['Н', 'н', 'НБ', 'н/б', 'Ж', 'ж', 'жоқ', 'A', 'a', 'abs', 'Absent', 'H'])
  check('absence ' + t, cm(t, false).kind === 'absent');
for (const t of ['n.c.', 'н.п.', 'е.а.', 'N.C.'])
  check('not considered ' + t, cm(t, false).kind === 'nc');
check('gray cell is nc', cm('', true).kind === 'nc');
check('number', cm('90', false).value === 90);
check('decimal comma', cm('85,5', false).value === 85.5);
check('empty', cm(' ', false).kind === 'empty');
check('unknown text', cm('?', false).kind === 'other');

// ---------- 2. Parser on the real layout, in EN / RU / KK ----------
for (const lang of ['en', 'ru', 'kk']) {
  const terms = buildMatrices(lang);
  const cur = PGP.structure(terms['2026-1']);
  check(lang + ' subjects in current term', cur.subjects.length === 6, cur.subjects.length);
  const s24 = cur.subjects.find((s) => s.name === 'S24');
  check(lang + ' groups', s24.groups.map((g) => g.type).join('+') === 'L+P+S', s24.groups.map((g) => g.type).join('+'));
  check(lang + ' lessons per group', s24.groups[0].lessons.length === 15);
  check(lang + ' rk1', s24.agg.rk1 === 90);
  check(lang + ' r1', s24.agg.r1 === 91.08);
  check(lang + ' admission', s24.agg.admission === 46, s24.agg.admission);
  check(lang + ' not permitted text', s24.agg.notPermitted === true, s24.agg.examText);
  check(lang + ' letter', s24.agg.letter === 'F');
  const s25 = cur.subjects.find((s) => s.name === 'S25');
  check(lang + ' not permitted in coursework column', s25.agg.notPermittedIn === 'coursework', s25.agg.notPermittedIn);
  check(lang + ' n.c. detected', s24.groups[1].lessons[4].mark.kind === 'nc');
  check(lang + ' language detection', PGP.detectLang(terms['2026-1'].labels) === lang, PGP.detectLang(terms['2026-1'].labels));
}

// ---------- 3. Platonus formulas reproduce the page ----------
const terms = buildMatrices('en');
const all = Object.entries(terms).map(([term, m]) => ({ term, subjects: PGP.structure(m).subjects }));
let tkChecks = 0, tkAllChecks = 0, rChecks = 0;
for (const { term, subjects } of all) {
  for (const s of subjects) {
    for (const g of s.groups) for (const h of [1, 2]) {
      if (g.tk[h] == null) continue;
      tkChecks++;
      check(`group TK ${term} ${s.name} ${g.type} h${h}`, approx(PGP.groupTK(g, h), g.tk[h]), [PGP.groupTK(g, h), g.tk[h]]);
    }
    if (PGP.subjectKind(s) !== 'regular') continue;
    const now = PGP.platonusNow(s);
    for (const h of [1, 2]) {
      const shown = h === 1 ? s.agg.tkAll1 : s.agg.tkAll2;
      if (shown != null) {
        tkAllChecks++;
        check(`TK_all ${term} ${s.name} h${h}`, approx(now.tkAll[h], shown, 0.02), [now.tkAll[h], shown]);
      }
      const R = h === 1 ? s.agg.r1 : s.agg.r2, RK = h === 1 ? s.agg.rk1 : s.agg.rk2;
      if (R != null && RK != null) {
        rChecks++;
        // RK is shown truncated: true RK in [RK, RK+1)
        const rkTrue = 2 * R - now.tkAll[h];
        check(`R = (TK_all + RK)/2 ${term} ${s.name} h${h}`, rkTrue >= RK - 0.02 && rkTrue < RK + 1.02, [rkTrue, RK]);
      }
    }
  }
}
console.log(`formula checks: group TK ${tkChecks}, TK_all ${tkAllChecks}, rating ${rChecks}`);

// ---------- 4. Danger detection ----------
{
  // Inject an absence (RU "Н"), a Kazakh "Ж", an English "A", a failing mark and an unknown mark into S24.
  const patched = buildMatrices('ru', (term, subj, gi, [h1, h2]) => {
    if (term === '2026-1' && subj === 'S24' && gi === 0) { h1 = h1.slice(); h1[1] = 'Н'; h1[2] = '45'; h1[3] = '65'; }
    if (term === '2026-1' && subj === 'S24' && gi === 2) { h1 = h1.slice(); h1[0] = 'Ж'; h1[5] = '??'; }
    if (term === '2026-1' && subj === 'S29' && gi === 2) { h2 = h2.slice(); h2[0] = 'A'; h2[2] = '_'; }
    return [h1, h2];
  });
  const subjects = PGP.structure(patched['2026-1']).subjects;
  const d = PGP.findDangers(subjects, PGP.DEFAULT_SETTINGS);
  const types = d.map((x) => x.type);
  check('absences found (Н, Ж, A)', types.filter((t) => t === 'absent').length === 3, types);
  check('failing mark found', d.some((x) => x.type === 'fail' && x.value === 45));
  check('low mark found', d.some((x) => x.type === 'low' && x.value === 65));
  check('unknown mark found', d.some((x) => x.type === 'unknown' && x.value === '??'));
  check('gap found', d.some((x) => x.type === 'gap'));
  check('mid-term "not permitted" not flagged', !d.some((x) => x.type === 'notPermitted'));
  check('mid-term F not flagged', !d.some((x) => x.type === 'letter'));
  const clean = PGP.findDangers(PGP.structure(terms['2026-1']).subjects, PGP.DEFAULT_SETTINGS);
  check('real current term: no false alarms', clean.filter((x) => x.level !== 'info').length === 0, clean);
}

// ---------- 5. Model: learn from past terms, backtest, forecast current term ----------
const history = all.filter((t) => t.term !== '2026-1').flatMap((t) => t.subjects);
const current = all.find((t) => t.term === '2026-1').subjects;
const t0 = Date.now();
const model = PGP.trainAndValidate(history);
const ms = Date.now() - t0;
const p = model.params;
console.log('\nlearned params:', JSON.stringify({
  markMean: +p.markMean.toFixed(2), markSD: +p.markSD.toFixed(2), tau: +p.tau.toFixed(2),
  absenceRate: +p.absenceRate.toFixed(4), rkOffset: +p.rkOffset.toFixed(2), rkSD: +p.rkSD.toFixed(2),
  examOffset: +p.examOffset.toFixed(2), examSD: +p.examSD.toFixed(2), n: p.n,
}));
const mt = model.metrics;
console.log('backtest:', JSON.stringify({
  subjects: mt.subjects, snapshots: mt.snapshots, maeStructural: +mt.maeStructural.toFixed(2),
  maeWithRidge: +mt.maeWithRidge.toFixed(2), useRidge: model.useRidge, bias: +mt.bias.toFixed(2),
  coverage80: +mt.coverage80.toFixed(2), byCutoff: mt.byCutoff,
}), `(${ms} ms)`);
check('backtest ran on all completed regular subjects', mt.subjects >= 20, mt.subjects);
check('backtest error is reasonable (< 6 points)', mt.mae < 6, mt.mae);

const results = PGP.forecastAll(current, model);
console.log('\ncurrent term forecasts:');
for (const r of results) {
  const f = r.forecast;
  console.log(`  ${r.subject.name.padEnd(4)} so far ${r.so.average.toFixed(1)}  forecast ${f.total} [${f.low}-${f.high}] ${f.letter}  pFail ${(f.pFail * 100).toFixed(1)}%  risk ${f.risk}  exam needed ${f.examNeeded.map((e) => e.letter + ':' + e.exam).join(' ')}`);
  check('forecast in range ' + r.subject.name, f.status === 'forecast' && f.low <= f.total && f.total <= f.high && f.low >= 0 && f.high <= 100, f);
  check('forecast deterministic ' + r.subject.name, PGP.forecastSubject(r.subject, model.params, { correction: f.correction }).total === f.total);
}

// Weak student scenario: same layout, low marks and absences -> must show high risk.
{
  const weak = buildMatrices('en', (term, subj, gi, [h1, h2]) => {
    if (term !== '2026-1') return [h1, h2];
    const f = (v) => (v === 'x' || v === '_' ? v : String(Math.max(0, Math.round(parseFloat(v) * 0.55))));
    h1 = h1.map(f); h2 = h2.map(f);
    if (gi === 0) { h1[3] = 'Н'; h2[1] = 'Н'; }
    return [h1, h2];
  });
  const ws = PGP.structure(weak['2026-1']).subjects;
  ws.forEach((s) => { s.agg.rk1 = 40; s.agg.r1 = null; });
  const wr = PGP.forecastAll(ws, model);
  check('weak student flagged high risk', wr.every((r) => r.forecast.risk === 'high'), wr.map((r) => [r.forecast.total, r.forecast.pFail]));
}

// Switching the interface language must not change any number: same marks, names in EN / RU / KK.
{
  const NAMES = { en: 'Subject ', ru: 'Дисциплина ', kk: 'Пән ' };
  const byLang = {};
  for (const lang of ['en', 'ru', 'kk']) {
    const tm = buildMatrices(lang);
    for (const m of Object.values(tm)) {
      const renamed = new Map();
      for (const r of m.rows) {
        if (!renamed.has(r[0].k)) renamed.set(r[0].k, { ...r[0], t: NAMES[lang] + r[0].t });
        r[0] = renamed.get(r[0].k);
      }
    }
    const hist = Object.entries(tm).filter(([t]) => t !== '2026-1').flatMap(([, m]) => PGP.structure(m).subjects);
    const mdl = PGP.trainAndValidate(hist);
    byLang[lang] = PGP.forecastAll(PGP.structure(tm['2026-1']).subjects, mdl)
      .map((r) => [r.forecast.total, r.forecast.low, r.forecast.high, r.forecast.letter, r.forecast.pFail].join('/')).join(' ');
  }
  check('forecast is the same in EN and RU', byLang.en === byLang.ru, byLang);
  check('forecast is the same in EN and KK', byLang.en === byLang.kk, byLang);
}

// Completed subject returns the official value, untouched.
{
  const done = history.find((s) => PGP.isComplete(s) && PGP.subjectKind(s) === 'regular');
  const f = PGP.forecastSubject(done, model.params);
  check('completed subject shows official total', f.status === 'final' && f.total === done.agg.totalPct);
}
// Exam-needed arithmetic: round(0.6*adm + 0.4*exam) >= target  ->  exam >= (target - 0.5 - 0.6*adm) / 0.4
// adm 90: total 90 needs 88.75; total 95 needs 101.25 (not reachable); pass always needs exam >= 50.
check('exam needed math', PGP.examNeeded(90, 90) === 88.75 && PGP.examNeeded(90, 95) > 100 && PGP.examNeeded(80, 50) === 50,
  [PGP.examNeeded(90, 90), PGP.examNeeded(90, 95), PGP.examNeeded(80, 50)]);

// Every UI string exists in all languages.
for (const k of Object.keys(PGP.STRINGS.en)) for (const lang of ['ru', 'kk'])
  check(`i18n ${lang}.${k}`, PGP.STRINGS[lang][k] !== undefined);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
