/*
 * Grade forecast model.
 *
 * Layer 1 - Platonus rules (verified on real gradebook rows):
 *   TK(group, half)  = sum(marks; empty = 0) / count(lessons that are not "n.c.")
 *   TK_all(half)     = weighted TK of groups: SRSP 0.3, Lecture 0.2, Lab/Practice 0.5
 *                      (P+SRSP -> 0.7/0.3, L+SRSP -> 0.7/0.3)
 *   R(half)          = (TK_all + RK) / 2
 *   Admission        = round((R1 + R2) / 2)
 *   Total            = round(0.6 * Admission + 0.4 * Exam)
 *
 * Layer 2 - learned from the student's own past terms (empirical Bayes):
 *   mark level and spread, absence rate, RK-vs-TK offset, exam-vs-admission offset.
 *
 * Layer 3 - ridge regression on backtest snapshots of past subjects, used only if
 *   leave-one-subject-out validation shows it reduces error.
 *
 * Monte Carlo simulation of the remaining lessons/RK/exam gives a range and a fail probability.
 * Everything runs locally in the browser. Output is a FORECAST, not an official grade.
 */
(function (root) {
  'use strict';
  const PGP = (root.PGP = root.PGP || {});

  const DEFAULT_PRIORS = {
    markMean: 85, markSD: 7, tau: 5, absenceRate: 0.02,
    rkOffset: 0, rkSD: 5, examOffset: 0, examSD: 9,
  };
  const PASS = 50;
  const LETTERS = [
    [95, 'A'], [90, 'A-'], [85, 'B+'], [80, 'B'], [75, 'B-'], [70, 'C+'],
    [65, 'C'], [60, 'C-'], [55, 'D+'], [50, 'D'], [25, 'FX'], [0, 'F'],
  ];

  function letterFor(x) {
    for (const [min, l] of LETTERS) if (x >= min) return l;
    return 'F';
  }
  function nextLetterAbove(x) {
    let best = null;
    for (const [min, l] of LETTERS) if (min > x) best = { min, letter: l };
    return best;
  }
  const clip = (x, lo = 0, hi = 100) => Math.min(hi, Math.max(lo, x));
  const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : NaN);

  // Deterministic PRNG so the same page always shows the same numbers.
  function rng(seed) {
    let a = seed >>> 0;
    const next = () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    let spare = null;
    next.normal = () => {
      if (spare !== null) { const s = spare; spare = null; return s; }
      let u = 0, v = 0;
      while (u === 0) u = next();
      v = next();
      const r = Math.sqrt(-2 * Math.log(u));
      spare = r * Math.sin(2 * Math.PI * v);
      return r * Math.cos(2 * Math.PI * v);
    };
    return next;
  }
  function hashString(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }

  /**
   * Seed for one subject's simulation, built only from its marks, never from text.
   * Names, group codes and letters differ between the EN / RU / KK interface, and a
   * name-based seed made the forecast change when the student switched language.
   */
  function subjectSeed(s) {
    const mark = (m) => (m.kind === 'num' ? String(m.value) : m.kind.charAt(0));
    const groups = (s.groups || []).map((g) => g.type + ':' + g.lessons.map((l) => mark(l.mark)).join(','));
    const a = s.agg || {};
    const nums = ['tkAll1', 'rk1', 'r1', 'tkAll2', 'rk2', 'r2', 'admission', 'exam', 'totalPct'].map((k) => (a[k] == null ? '' : a[k]));
    return hashString(groups.join(';') + '|' + nums.join(','));
  }

  // ---------- Platonus rules ----------

  function category(type) {
    if (type === 'L') return 'L';
    if (type === 'S') return 'S';
    if (type === 'SP') return 'SP';
    return 'P';
  }

  /** Rule-based weights per group (verified: L+Lab+SRSP = .2/.5/.3, P+SRSP = .7/.3). */
  function ruleWeights(groups) {
    const cats = groups.map((g) => category(g.type));
    const has = (c) => cats.includes(c);
    const W = {};
    const rest = has('S') ? 0.7 : 1;
    if (has('S')) W.S = 0.3;
    if (has('L') && has('P')) { W.L = 0.2; W.P = rest - 0.2; }
    else if (has('L')) W.L = rest;
    else if (has('P')) W.P = rest;
    else if (has('S')) W.S = 1;
    const count = {};
    cats.forEach((c) => (count[c] = (count[c] || 0) + 1));
    return cats.map((c) => (W[c] || 0) / count[c]);
  }

  /** Lesson slots of one group in one half: known values, number of open (empty) slots, counted lessons. */
  function halfSlots(group, half) {
    const known = [];
    let open = 0, absences = 0, other = 0, counted = 0;
    for (const l of group.lessons) {
      if (l.half !== half) continue;
      const m = l.mark;
      if (m.kind === 'nc') continue;
      counted++;
      if (m.kind === 'num') known.push(m.value);
      else if (m.kind === 'absent') { known.push(0); absences++; }
      else if (m.kind === 'empty') open++;
      else { other++; open++; } // unrecognized text: treat as not yet graded
    }
    return { known, open, absences, other, counted };
  }

  function groupTK(group, half) {
    const s = halfSlots(group, half);
    return s.counted ? s.known.reduce((a, b) => a + b, 0) / s.counted : 0;
  }

  /**
   * Use rule weights, but if Platonus shows TK_all and per-group TK and they disagree,
   * fit the weights to what the page shows (handles universities with other weightings).
   */
  function resolveWeights(subject) {
    const groups = subject.groups;
    const rule = ruleWeights(groups);
    const obs = [];
    for (const h of [1, 2]) {
      const shown = h === 1 ? subject.agg.tkAll1 : subject.agg.tkAll2;
      const tks = groups.map((g) => g.tk && g.tk[h]);
      if (shown != null && tks.every((t) => t != null)) obs.push({ shown, tks });
    }
    if (!obs.length || groups.length < 2) return { weights: rule, source: 'rule' };
    const err = (w) => obs.reduce((e, o) => e + Math.abs(o.tks.reduce((s, t, i) => s + w[i] * t, 0) - o.shown), 0) / obs.length;
    if (err(rule) <= 0.06) return { weights: rule, source: 'rule' };
    // Grid search on the simplex (step 0.05) for up to 4 groups.
    let best = rule, bestErr = err(rule);
    const n = groups.length;
    const steps = 20;
    const rec = (i, left, acc) => {
      if (i === n - 1) {
        const w = acc.concat([left / steps]);
        const e = err(w);
        if (e < bestErr - 1e-9) { bestErr = e; best = w; }
        return;
      }
      for (let k = 0; k <= left; k++) rec(i + 1, left - k, acc.concat([k / steps]));
    };
    if (n <= 4) rec(0, steps, []);
    return { weights: best, source: bestErr < err(rule) ? 'fitted' : 'rule' };
  }

  function subjectKind(s) {
    const hasLessons = s.groups.some((g) => g.lessons.some((l) => l.mark.kind === 'num' || l.mark.kind === 'absent'));
    if (!hasLessons) return s.agg.practice != null || s.groups.some((g) => g.type === 'SP') ? 'practice' : 'nodata';
    return 'regular';
  }

  function finalExamValue(agg) {
    if (agg.exam != null) return agg.exam;
    if (agg.coursework != null && agg.totalPct > 0) return agg.coursework;
    return null;
  }

  function isComplete(s) {
    const a = s.agg;
    return a.totalPct != null && a.totalPct > 0 && (finalExamValue(a) != null || a.practice != null);
  }

  /** Values exactly as Platonus would compute them right now (empty lessons count as 0). */
  function platonusNow(s) {
    const { weights } = resolveWeights(s);
    const tkAll = {};
    for (const h of [1, 2]) tkAll[h] = s.groups.reduce((acc, g, i) => acc + weights[i] * groupTK(g, h), 0);
    return { tkAll, weights };
  }

  /** Simple "so far" numbers for display. */
  function soFar(s) {
    const vals = [];
    let absences = 0, lessons = 0;
    for (const g of s.groups) for (const l of g.lessons) {
      if (l.mark.kind === 'num') { vals.push(l.mark.value); lessons++; }
      else if (l.mark.kind === 'absent') { vals.push(0); absences++; lessons++; }
    }
    return { average: vals.length ? mean(vals) : null, absences, lessons };
  }

  // ---------- learning from history ----------

  /**
   * Learn the student's parameters from completed subjects (empirical Bayes with shrinkage to priors).
   * Returns params + the raw samples (for diagnostics).
   */
  function learnParams(history, priors = DEFAULT_PRIORS) {
    const done = history.filter((s) => isComplete(s) && subjectKind(s) === 'regular');
    const allMarks = [];
    const subjMeans = [];
    let withinSS = 0, withinN = 0, absences = 0, observed = 0;
    const rkRes = [], examRes = [];

    for (const s of done) {
      const marks = [];
      for (const g of s.groups) for (const l of g.lessons) {
        if (l.mark.kind === 'num') { marks.push(l.mark.value); observed++; }
        else if (l.mark.kind === 'absent') { absences++; observed++; }
      }
      if (marks.length) {
        const m = mean(marks);
        subjMeans.push({ m, n: marks.length });
        for (const x of marks) { withinSS += (x - m) ** 2; withinN++; }
        allMarks.push(...marks);
      }
      const { tkAll } = platonusNow(s);
      for (const h of [1, 2]) {
        const rk = h === 1 ? s.agg.rk1 : s.agg.rk2;
        if (rk != null) rkRes.push(Math.min(100, rk + 0.5) - tkAll[h]);
      }
      const ex = finalExamValue(s.agg);
      if (ex != null && s.agg.r1 != null && s.agg.r2 != null) examRes.push(ex - (s.agg.r1 + s.agg.r2) / 2);
    }

    const k0 = 3;
    const shrinkMean = (xs, prior) => (xs.reduce((a, b) => a + b, 0) + k0 * prior) / (xs.length + k0);
    const shrinkSD = (xs, priorSD) => {
      if (!xs.length) return priorSD;
      const m = mean(xs);
      const ss = xs.reduce((a, x) => a + (x - m) ** 2, 0);
      return Math.sqrt((ss + k0 * priorSD * priorSD) / (xs.length + k0));
    };

    const markSD = withinN > 1
      ? Math.sqrt((withinSS + k0 * priors.markSD ** 2) / (withinN - subjMeans.length + k0))
      : priors.markSD;
    // Between-subject spread of the student's means (tau), method of moments with a floor.
    let tau = priors.tau;
    if (subjMeans.length >= 3) {
      const gm = mean(subjMeans.map((x) => x.m));
      const between = mean(subjMeans.map((x) => (x.m - gm) ** 2));
      const noise = mean(subjMeans.map((x) => (markSD * markSD) / x.n));
      tau = Math.sqrt(Math.max(4, between - noise));
    }

    return {
      markMean: allMarks.length ? shrinkMean(allMarks, priors.markMean) : priors.markMean,
      markSD,
      tau,
      absenceRate: (absences + 2 * priors.absenceRate) / (observed + 2),
      rkOffset: shrinkMean(rkRes, priors.rkOffset),
      rkSD: shrinkSD(rkRes, priors.rkSD),
      examOffset: shrinkMean(examRes, priors.examOffset),
      examSD: shrinkSD(examRes, priors.examSD),
      n: { subjects: done.length, marks: allMarks.length, rk: rkRes.length, exam: examRes.length },
    };
  }

  // ---------- forecasting ----------

  /** Everything the simulator needs for one subject, prepared once. */
  function prepare(s, params) {
    const { weights, source } = resolveWeights(s);
    const subjMarks = [];
    let absences = 0, observed = 0;
    for (const g of s.groups) for (const l of g.lessons) {
      if (l.mark.kind === 'num') { subjMarks.push(l.mark.value); observed++; }
      else if (l.mark.kind === 'absent') { absences++; observed++; }
    }
    const sigma2 = params.markSD ** 2;
    const tau2 = params.tau ** 2;
    // Posterior for the subject's mean mark (normal-normal).
    const postVar = 1 / (1 / tau2 + subjMarks.length / sigma2);
    const subjMean = postVar * (params.markMean / tau2 + subjMarks.reduce((a, b) => a + b, 0) / sigma2);
    const pAbs = (absences + 2 * params.absenceRate) / (observed + 2);
    const kGroup = 3;
    const groups = s.groups.map((g, i) => {
      const nums = g.lessons.filter((l) => l.mark.kind === 'num').map((l) => l.mark.value);
      const gMean = (nums.reduce((a, b) => a + b, 0) + kGroup * subjMean) / (nums.length + kGroup);
      return { w: weights[i], gMean, half: { 1: halfSlots(g, 1), 2: halfSlots(g, 2) } };
    });
    const rk = { 1: s.agg.rk1, 2: s.agg.rk2 };
    return { groups, rk, exam: finalExamValue(s.agg), subjMean, postSD: Math.sqrt(postVar), pAbs, weightSource: source, observed };
  }

  /** One pass through the Platonus formulas. draw = null gives the deterministic point forecast. */
  function runOnce(p, params, draw) {
    const shift = draw ? draw.normal() * p.postSD : 0;
    const tkAll = { 1: 0, 2: 0 };
    for (const g of p.groups) {
      for (const h of [1, 2]) {
        const sl = g.half[h];
        if (!sl.counted) continue;
        let sum = sl.known.reduce((a, b) => a + b, 0);
        for (let i = 0; i < sl.open; i++) {
          if (draw) sum += draw() < p.pAbs ? 0 : clip(Math.round(g.gMean + shift + draw.normal() * params.markSD));
          else sum += (1 - p.pAbs) * g.gMean;
        }
        tkAll[h] += g.w * (sum / sl.counted);
      }
    }
    const R = {};
    for (const h of [1, 2]) {
      const rk = p.rk[h] != null
        ? Math.min(100, p.rk[h] + 0.5)
        : clip(tkAll[h] + params.rkOffset + (draw ? draw.normal() * params.rkSD : 0));
      R[h] = (tkAll[h] + rk) / 2;
    }
    const admRaw = (R[1] + R[2]) / 2;
    const adm = Math.round(admRaw);
    const permitted = R[1] >= PASS && R[2] >= PASS;
    const exam = p.exam != null ? p.exam : clip(admRaw + params.examOffset + (draw ? draw.normal() * params.examSD : 0));
    const total = permitted ? 0.6 * adm + 0.4 * exam : 0.6 * adm;
    return { R, adm, admRaw, exam, total, permitted, pass: permitted && exam >= PASS && total >= PASS - 0.5 };
  }

  function quantile(sorted, q) {
    const i = (sorted.length - 1) * q;
    const lo = Math.floor(i), hi = Math.ceil(i);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
  }

  /** Smallest exam score that gives at least `target` total, for a given admission. */
  function examNeeded(adm, target) {
    const e = Math.ceil(((target - 0.5) - 0.6 * adm) / 0.4 * 100) / 100;
    return Math.max(PASS, e);
  }

  /**
   * Forecast one subject.
   * opts: { sims, correction } - correction is the ridge-model shift (points), 0 if unused.
   */
  function forecastSubject(s, params, opts = {}) {
    const kind = subjectKind(s);
    if (isComplete(s)) {
      return { status: 'final', total: s.agg.totalPct, letter: s.agg.letter || letterFor(s.agg.totalPct) };
    }
    if (kind !== 'regular') return { status: 'nodata', kind };

    const p = prepare(s, params);
    const point = runOnce(p, params, null);
    const sims = opts.sims || 600;
    const draw = rng(subjectSeed(s));
    const totals = [];
    let passCount = 0, r1Low = 0, r2Low = 0;
    for (let i = 0; i < sims; i++) {
      const r = runOnce(p, params, draw);
      totals.push(r.total);
      if (r.pass) passCount++;
      if (r.R[1] < PASS) r1Low++;
      if (r.R[2] < PASS) r2Low++;
    }
    totals.sort((a, b) => a - b);
    const corr = opts.correction || 0;
    const median = clip(quantile(totals, 0.5) + corr);
    const forecast = Math.round(median);
    const nextUp = nextLetterAbove(forecast);
    const needed = [];
    const curLetterMin = LETTERS.find(([min]) => forecast >= min);
    if (curLetterMin && curLetterMin[0] >= PASS) needed.push({ letter: curLetterMin[1], min: curLetterMin[0], exam: examNeeded(point.adm, curLetterMin[0]) });
    if (nextUp && nextUp.min >= PASS) needed.push({ letter: nextUp.letter, min: nextUp.min, exam: examNeeded(point.adm, nextUp.min) });
    if (!needed.some((n) => n.min === PASS)) needed.unshift({ letter: 'D', min: PASS, exam: examNeeded(point.adm, PASS) });

    const pFail = 1 - passCount / sims;
    return {
      status: 'forecast',
      total: forecast,
      low: Math.round(clip(quantile(totals, 0.1) + corr)),
      high: Math.round(clip(quantile(totals, 0.9) + corr)),
      letter: letterFor(forecast),
      pFail,
      pR1Low: r1Low / sims,
      pR2Low: r2Low / sims,
      admission: point.adm,
      r1: point.R[1],
      r2: point.R[2],
      examNeeded: needed.filter((n) => n.exam <= 100 || n.min === PASS),
      risk: pFail >= 0.2 || quantile(totals, 0.1) + corr < PASS ? 'high' : pFail >= 0.05 || forecast < 75 ? 'medium' : 'low',
      weightSource: p.weightSource,
      pointRaw: point.total,
      correction: corr,
    };
  }

  // ---------- backtest + ridge regression ----------

  const CUTOFFS = [4, 7, 10, 13];

  /** Copy of a completed subject as it looked at `cutoff` week: later marks, RKs and exam hidden. */
  function maskAt(s, cutoff) {
    const groups = s.groups.map((g) => ({
      ...g,
      tk: {},
      lessons: g.lessons.map((l) => (l.week > cutoff && l.mark.kind !== 'nc' ? { ...l, mark: { kind: 'empty' } } : l)),
    }));
    const agg = {
      ...s.agg,
      tkAll1: null, tkAll2: null, r1: null, r2: null, admission: null, exam: null, totalPct: null, letter: '',
      coursework: null,
      rk1: cutoff >= 8 ? s.agg.rk1 : null,
      rk2: null,
    };
    return { ...s, groups, agg };
  }

  function actualTotal(s) { return s.agg.totalPct; }

  function features(masked, p, point, params, cutoff) {
    const sf = soFar(masked);
    const rkGap = masked.agg.rk1 != null ? masked.agg.rk1 - p.subjMean : 0;
    return [
      1,
      (point.total - 85) / 10,
      cutoff / 15,
      (p.subjMean - params.markMean) / 5,
      sf.absences,
      masked.agg.rk1 != null ? 1 : 0,
      rkGap / 5,
    ];
  }

  function solveRidge(X, y, lambda) {
    const d = X[0].length;
    const A = Array.from({ length: d }, () => new Array(d).fill(0));
    const b = new Array(d).fill(0);
    for (let i = 0; i < X.length; i++) {
      for (let j = 0; j < d; j++) {
        b[j] += X[i][j] * y[i];
        for (let k = 0; k < d; k++) A[j][k] += X[i][j] * X[i][k];
      }
    }
    for (let j = 1; j < d; j++) A[j][j] += lambda; // intercept not penalized
    A[0][0] += 1e-6;
    // Gaussian elimination
    for (let c = 0; c < d; c++) {
      let piv = c;
      for (let r = c + 1; r < d; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
      [A[c], A[piv]] = [A[piv], A[c]];
      [b[c], b[piv]] = [b[piv], b[c]];
      for (let r = 0; r < d; r++) {
        if (r === c || A[c][c] === 0) continue;
        const f = A[r][c] / A[c][c];
        for (let k = c; k < d; k++) A[r][k] -= f * A[c][k];
        b[r] -= f * b[c];
      }
    }
    return b.map((v, i) => (A[i][i] ? v / A[i][i] : 0));
  }
  const dot = (w, x) => w.reduce((s, wi, i) => s + wi * x[i], 0);

  /**
   * Train + validate on the student's history.
   * Leave-one-subject-out: the held-out subject never informs its own parameters or ridge weights.
   */
  function trainAndValidate(history, opts = {}) {
    const lambda = opts.lambda == null ? 8 : opts.lambda;
    const done = history.filter((s) => isComplete(s) && subjectKind(s) === 'regular' && actualTotal(s) > 0);
    const params = learnParams(history);
    if (done.length < 4) {
      return { params, ridge: null, useRidge: false, metrics: { subjects: done.length, snapshots: 0 } };
    }
    // Snapshots with leave-one-out parameters.
    const snaps = [];
    done.forEach((s, idx) => {
      const others = history.filter((h) => h !== s);
      const pLoo = learnParams(others);
      for (const c of CUTOFFS) {
        const m = maskAt(s, c);
        const prep = prepare(m, pLoo);
        const point = runOnce(prep, pLoo, null);
        const y = actualTotal(s);
        snaps.push({ subj: idx, cutoff: c, x: features(m, prep, point, pLoo, c), point: point.total, y, masked: m, pLoo });
      }
    });
    // LOSO CV for the ridge layer.
    let errBase = 0, errRidge = 0, bias = 0;
    const perCut = {};
    for (const sn of snaps) {
      const train = snaps.filter((t) => t.subj !== sn.subj);
      const w = solveRidge(train.map((t) => t.x), train.map((t) => t.y - t.point), lambda);
      const corr = Math.max(-10, Math.min(10, dot(w, sn.x)));
      sn.corr = corr;
      const eb = Math.abs(Math.round(sn.point) - sn.y);
      const er = Math.abs(Math.round(clip(sn.point + corr)) - sn.y);
      errBase += eb; errRidge += er; bias += sn.point - sn.y;
      perCut[sn.cutoff] = perCut[sn.cutoff] || { base: 0, ridge: 0, n: 0 };
      perCut[sn.cutoff].base += eb; perCut[sn.cutoff].ridge += er; perCut[sn.cutoff].n++;
    }
    const n = snaps.length;
    const maeBase = errBase / n, maeRidge = errRidge / n;
    const useRidge = maeRidge < maeBase * 0.97;
    // Interval coverage (does the 80% range contain the real total?) using LOO params.
    let covered = 0;
    for (const sn of snaps) {
      const f = forecastSubject(sn.masked, sn.pLoo, { sims: 200, correction: useRidge ? sn.corr : 0 });
      if (f.status === 'forecast' && sn.y >= f.low && sn.y <= f.high) covered++;
    }
    const ridge = solveRidge(snaps.map((t) => t.x), snaps.map((t) => t.y - t.point), lambda);
    const byCutoff = {};
    for (const [c, v] of Object.entries(perCut)) byCutoff[c] = { mae: (useRidge ? v.ridge : v.base) / v.n, n: v.n };
    return {
      params,
      ridge,
      useRidge,
      metrics: {
        subjects: done.length,
        snapshots: n,
        maeStructural: maeBase,
        maeWithRidge: maeRidge,
        mae: useRidge ? maeRidge : maeBase,
        bias: bias / n,
        coverage80: covered / n,
        byCutoff,
      },
    };
  }

  /** Ridge correction for a live subject. */
  function correctionFor(s, model, cutoff) {
    if (!model || !model.useRidge || !model.ridge) return 0;
    const p = prepare(s, model.params);
    const point = runOnce(p, model.params, null);
    const x = features(s, p, point, model.params, cutoff);
    return Math.max(-10, Math.min(10, dot(model.ridge, x)));
  }

  /** Latest week that has any mark in the table (used as "now"). */
  function lastMarkedWeek(subjects) {
    let w = 0;
    for (const s of subjects) for (const g of s.groups) for (const l of g.lessons) {
      if ((l.mark.kind === 'num' || l.mark.kind === 'absent') && l.week > w) w = l.week;
    }
    return w;
  }

  /** Forecast every subject of the current page. */
  function forecastAll(subjects, model) {
    const cutoff = lastMarkedWeek(subjects);
    return subjects.map((s) => {
      const corr = correctionFor(s, model, cutoff);
      return { subject: s, so: soFar(s), forecast: forecastSubject(s, model.params, { correction: corr }) };
    });
  }

  Object.assign(PGP, {
    DEFAULT_PRIORS, LETTERS, letterFor, subjectSeed, ruleWeights, resolveWeights, groupTK, halfSlots,
    platonusNow, soFar, learnParams, forecastSubject, trainAndValidate, forecastAll,
    lastMarkedWeek, isComplete, subjectKind, maskAt, examNeeded,
  });
  if (typeof module !== 'undefined' && module.exports) module.exports = PGP;
})(typeof globalThis !== 'undefined' ? globalThis : this);
