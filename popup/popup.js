/* Toolbar popup: last forecast summary + settings. Reads/writes only chrome.storage.local. */
(async function () {
  'use strict';
  const KEYS = { settings: 'pgp:settings', last: 'pgp:last' };
  const DEFAULTS = { failBelow: 50, warnBelow: 70, highlightGaps: true, highlights: true, panel: true };

  const T = {
    en: { title: 'Grade forecast', badge: 'FORECAST — NOT AN OFFICIAL GRADE', empty: 'Open your Platonus “Gradebook of current progress” page to see forecasts.',
      settings: 'Settings', showPanel: 'Show forecast panel', showHighlights: 'Highlight absences and risky marks', showGaps: 'Mark lessons with no mark yet',
      warnBelow: 'Warn about marks below', failBelow: 'Failing mark below',
      footer: 'Read-only. Never changes Platonus data, makes no academic decisions. All calculations stay in this browser.',
      updated: (d, term) => `Updated ${d}${term ? ' · ' + term : ''}`, final: 'final', high: 'High risk', medium: 'Medium', low: 'Low',
      metrics: (n, mae) => `Learned from ${n} past subjects · backtest error ±${mae}`, alerts: (c, a) => `${c} critical marks in the table (${a} absences)` },
    ru: { title: 'Прогноз оценки', badge: 'ПРОГНОЗ — НЕ ОФИЦИАЛЬНАЯ ОЦЕНКА', empty: 'Откройте страницу «Журнал текущей успеваемости» в Platonus, чтобы увидеть прогноз.',
      settings: 'Настройки', showPanel: 'Показывать панель прогноза', showHighlights: 'Выделять пропуски и опасные оценки', showGaps: 'Отмечать занятия без оценки',
      warnBelow: 'Предупреждать об оценках ниже', failBelow: 'Неудовлетворительно ниже',
      footer: 'Только чтение. Не изменяет данные Platonus и не принимает академических решений. Все вычисления — в этом браузере.',
      updated: (d, term) => `Обновлено ${d}${term ? ' · ' + term : ''}`, final: 'итог', high: 'Высокий риск', medium: 'Средний', low: 'Низкий',
      metrics: (n, mae) => `Обучено на ${n} прошлых дисциплинах · ошибка проверки ±${mae}`, alerts: (c, a) => `Опасных отметок в таблице: ${c} (пропусков: ${a})` },
    kk: { title: 'Баға болжамы', badge: 'БОЛЖАМ — РЕСМИ БАҒА ЕМЕС', empty: 'Болжамды көру үшін Platonus-та «Ағымды үлгерім журналы» бетін ашыңыз.',
      settings: 'Баптаулар', showPanel: 'Болжам панелін көрсету', showHighlights: 'Келмеген сабақтар мен қауіпті бағаларды белгілеу', showGaps: 'Бағасыз сабақтарды белгілеу',
      warnBelow: 'Осыдан төмен бағаларды ескерту', failBelow: 'Қанағаттанарлықсыз шегі',
      footer: 'Тек оқу. Platonus деректерін өзгертпейді, академиялық шешім қабылдамайды. Барлық есептеу осы браузерде.',
      updated: (d, term) => `Жаңартылды ${d}${term ? ' · ' + term : ''}`, final: 'қорытынды', high: 'Жоғары тәуекел', medium: 'Орташа', low: 'Төмен',
      metrics: (n, mae) => `${n} өткен пән бойынша үйретілді · тексеру қателігі ±${mae}`, alerts: (c, a) => `Кестеде қауіпті белгі: ${c} (келмеген: ${a})` },
  };

  const get = async (k) => { try { return (await chrome.storage.local.get(k))[k]; } catch (e) { return undefined; } };
  const last = await get(KEYS.last);
  const lang = (last && last.lang) || (navigator.language || 'en').slice(0, 2).replace('kz', 'kk');
  const S = T[lang] || T.en;
  document.documentElement.lang = lang;
  document.querySelectorAll('[data-i18n]').forEach((n) => { const v = S[n.dataset.i18n]; if (typeof v === 'string') n.textContent = v; });

  // Summary
  if (last && last.subjects && last.subjects.length) {
    document.getElementById('empty').hidden = true;
    document.getElementById('when').textContent = S.updated(new Date(last.at).toLocaleString(), last.term);
    const list = document.getElementById('list');
    const order = { high: 0, medium: 1, low: 2 };
    const subs = last.subjects.slice().sort((a, b) => (order[a.risk] ?? 3) - (order[b.risk] ?? 3) || (a.total ?? 999) - (b.total ?? 999));
    for (const s of subs) {
      if (s.status !== 'forecast' && s.status !== 'final') continue;
      const li = document.createElement('li');
      const name = document.createElement('span'); name.className = 'name'; name.textContent = s.name; name.title = s.name;
      const val = document.createElement('span'); val.className = 'val';
      val.textContent = s.status === 'final' ? `${s.total} ${s.letter}` : `≈${s.total} ${s.letter}`;
      const chip = document.createElement('span');
      chip.className = 'chip ' + (s.status === 'final' ? 'final' : s.risk);
      chip.textContent = s.status === 'final' ? S.final : S[s.risk];
      li.append(name, val, chip);
      list.append(li);
    }
    const bits = [];
    if (last.metrics && last.metrics.snapshots) bits.push(S.metrics(last.metrics.subjects, last.metrics.mae.toFixed(1)));
    if (last.dangers && last.dangers.critical) bits.push(S.alerts(last.dangers.critical, last.dangers.absences));
    document.getElementById('metrics').textContent = bits.join(' · ');
  }

  // Settings
  const settings = Object.assign({}, DEFAULTS, await get(KEYS.settings));
  const ids = ['panel', 'highlights', 'highlightGaps', 'warnBelow', 'failBelow'];
  for (const id of ids) {
    const input = document.getElementById(id);
    if (input.type === 'checkbox') input.checked = !!settings[id];
    else input.value = settings[id];
    input.addEventListener('change', async () => {
      if (input.type === 'checkbox') settings[id] = input.checked;
      else {
        const v = Math.round(Number(input.value));
        if (!Number.isFinite(v) || v < Number(input.min) || v > Number(input.max)) { input.value = settings[id]; return; }
        settings[id] = v;
      }
      try { await chrome.storage.local.set({ [KEYS.settings]: settings }); } catch (e) { /* ignore */ }
    });
  }
})();
