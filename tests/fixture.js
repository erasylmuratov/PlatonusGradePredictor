/*
 * Rebuilds the Platonus gradebook table layout (as a matrix, like readTableDom returns)
 * from the anonymized export in fixtures/history.txt, so the parser is tested on the real layout.
 */
const fs = require('fs');
const path = require('path');

const LABELS = {
  en: ['Subject', 'Study group', 'Tutor', 'The grade for course work', 'Practice training', 'Research', 'Rating access', 'Final control', 'Total mark / %', 'Total mark / Alphabetic'],
  ru: ['Дисциплина', 'Учебный поток', 'Преподаватель', 'Оценка за курсовую работу', 'Практика', 'Исследоват. работа', 'Рейтинг допуска', 'Итоговый контроль', 'Итоговая оценка / %', 'Итоговая оценка / Буквенная'],
  kk: ['Пән', 'Оқу ағымы', 'Оқытушы', 'Курсттық жұмыс үшін баға', 'Практика', 'Ғылыми-зерттеу жұмысы', 'Емтиханға жіберу рейтингі', 'Қорытынды бақылау', 'Қорытынды баға / %', 'Қорытынды баға / Әріптік'],
};
const NC = { en: 'n.c.', ru: 'н.п.', kk: 'е.а.' };

function labels(lang) {
  const L = LABELS[lang];
  return [L[0], L[1], L[2], '1', '2', '3', '4', '5', '6', '7', 'ТК1', 'ТК1 ОБЩ.', 'РК1', 'Р1',
    '8', '9', '10', '11', '12', '13', '14', '15', 'ТК2', 'ТК2 ОБЩ.', 'РК2', 'Р2', ...L.slice(3)];
}

function readLines() {
  const txt = fs.readFileSync(path.join(__dirname, 'fixtures', 'history.txt'), 'utf8');
  return txt.split(/\r?\n/).filter((l) => l && !l.startsWith('#'));
}

/** Build { term -> matrix } for a UI language. `patch(term, subject, groupIdx, cells)` may edit marks. */
function buildMatrices(lang = 'en', patch) {
  const byTerm = {};
  let row = 0;
  for (const line of readLines()) {
    const [term, subj, groupsTxt, aggTxt] = line.split('|');
    const agg = aggTxt.split(',');
    const m = (byTerm[term] = byTerm[term] || { labels: labels(lang), rows: [] });
    const first = row;
    const shared = (t, col) => ({ t, g: false, k: first + ':' + col });
    const groups = groupsTxt.split(';');
    groups.forEach((gTxt, gi) => {
      const [type, marks, tk] = gTxt.split(':');
      let [h1, h2] = marks.split('/').map((h) => h.split(','));
      const [tk1, tk2] = tk.split('/');
      if (patch) [h1, h2] = patch(term, subj, gi, [h1, h2]);
      const cell = (v, col) => (v === 'x' ? { t: NC[lang], g: true, k: row + ':' + col } : { t: v === '_' ? '' : v, g: false, k: row + ':' + col });
      const r = [];
      r[0] = shared(subj, 0);
      r[1] = { t: 'GRP 1-' + gi + '-' + type, g: false, k: row + ':1' };
      r[2] = { t: '', g: false, k: row + ':2' };
      h1.forEach((v, i) => (r[3 + i] = cell(v, 3 + i)));
      r[10] = { t: tk1 || '', g: false, k: row + ':10' };
      r[11] = shared(agg[0], 11); r[12] = shared(agg[1], 12); r[13] = shared(agg[2], 13);
      h2.forEach((v, i) => (r[14 + i] = cell(v, 14 + i)));
      r[22] = { t: tk2 || '', g: false, k: row + ':22' };
      r[23] = shared(agg[3], 23); r[24] = shared(agg[4], 24); r[25] = shared(agg[5], 25);
      for (let i = 6; i <= 12; i++) r[20 + i] = shared(agg[i] || '', 20 + i);
      m.rows.push(r);
      row++;
    });
  }
  return byTerm;
}

module.exports = { buildMatrices, labels, readLines };
