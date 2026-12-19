import {
  DEFAULT_CONFIG,
  clamp,
  parseNumber,
  formatDuration,
  formatTimeOffset,
  resolveRates,
  calculateSession,
  buildReportText,
  encodeSharePayload,
  decodeSharePayload,
  parseCSV,
} from './src/calc.js';

const STORAGE_KEYS = {
  session: 'fuel_calc_session_v2',
  theme: 'fuel_calc_theme_v1',
  cachedConfig: 'fuel_calc_config_cache_v1',
};

function todayISO() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function makeId() {
  return `p_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function createDefaultSession() {
  return {
    date: todayISO(),
    note: '',
    durationMin: 120,
    ecoMode: 'eco',
    timeMode: 'same',
    participants: [
      {
        id: makeId(),
        name: 'Іван',
        inputMode: 'meter',
        kwh: '0.6',
        watts: '300',
        capacityWh: '512',
        fromPct: '0',
        toPct: '100',
        startMin: 0,
        endMin: 120,
      },
      {
        id: makeId(),
        name: 'Олена',
        inputMode: 'meter',
        kwh: '1.2',
        watts: '600',
        capacityWh: '1024',
        fromPct: '0',
        toPct: '100',
        startMin: 0,
        endMin: 120,
      },
      {
        id: makeId(),
        name: 'Петро',
        inputMode: 'meter',
        kwh: '2.0',
        watts: '1000',
        capacityWh: '2048',
        fromPct: '20',
        toPct: '100',
        startMin: 0,
        endMin: 120,
      },
    ],
  };
}

function loadJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const state = {
  config: loadJSON(STORAGE_KEYS.cachedConfig, DEFAULT_CONFIG),
  session: loadJSON(STORAGE_KEYS.session, createDefaultSession()),
  history: [],
  historySource: 'local',
  theme: localStorage.getItem(STORAGE_KEYS.theme) || 'dark',
  openedFromShare: false,
  waitingWorker: null,
};

if (!state.session || !Array.isArray(state.session.participants)) {
  state.session = createDefaultSession();
}

function saveSession() {
  if (!state.openedFromShare) {
    localStorage.setItem(STORAGE_KEYS.session, JSON.stringify(state.session));
  }
}

const els = {
  generatorSubtitle: document.getElementById('generatorSubtitle'),
  themeToggle: document.getElementById('themeToggle'),
  stripRateA: document.getElementById('stripRateA'),
  stripRateB: document.getElementById('stripRateB'),
  historyCount: document.getElementById('historyCount'),
  updateBanner: document.getElementById('updateBanner'),
  reloadAppBtn: document.getElementById('reloadAppBtn'),
  sharedBanner: document.getElementById('sharedBanner'),
  dismissSharedBtn: document.getElementById('dismissSharedBtn'),

  sessionDate: document.getElementById('sessionDate'),
  sessionNote: document.getElementById('sessionNote'),
  sessionHours: document.getElementById('sessionHours'),
  sessionMinutes: document.getElementById('sessionMinutes'),
  durationTotalLabel: document.getElementById('durationTotalLabel'),
  modeHint: document.getElementById('modeHint'),
  timeModeHelp: document.getElementById('timeModeHelp'),

  loadValueLabel: document.getElementById('loadValueLabel'),
  loadBar: document.getElementById('loadBar'),
  loadAdvice: document.getElementById('loadAdvice'),

  participantsList: document.getElementById('participantsList'),
  participantsCountLabel: document.getElementById('participantsCountLabel'),
  addParticipantBtn: document.getElementById('addParticipantBtn'),

  summaryTotal: document.getElementById('summaryTotal'),
  summaryPerKwh: document.getElementById('summaryPerKwh'),
  summaryFuel: document.getElementById('summaryFuel'),
  summaryMaint: document.getElementById('summaryMaint'),
  summaryKwh: document.getElementById('summaryKwh'),
  summaryUnused: document.getElementById('summaryUnused'),
  participantsWarning: document.getElementById('participantsWarning'),
  explainBody: document.getElementById('explainBody'),

  copyReportBtn: document.getElementById('copyReportBtn'),
  shareLinkBtn: document.getElementById('shareLinkBtn'),

  configMetaLabel: document.getElementById('configMetaLabel'),
  roRateAEco: document.getElementById('roRateAEco'),
  roRateAEcoSub: document.getElementById('roRateAEcoSub'),
  roRateANorm: document.getElementById('roRateANorm'),
  roRateANormSub: document.getElementById('roRateANormSub'),
  roRateB: document.getElementById('roRateB'),
  roRateBSub: document.getElementById('roRateBSub'),
  tariffBreakdownList: document.getElementById('tariffBreakdownList'),
  telegramGroupLink: document.getElementById('telegramGroupLink'),
  generatorMemoList: document.getElementById('generatorMemoList'),

  historySourceLabel: document.getElementById('historySourceLabel'),
  histSessions: document.getElementById('histSessions'),
  histLiters: document.getElementById('histLiters'),
  histKwh: document.getElementById('histKwh'),
  histMaint: document.getElementById('histMaint'),
  openSheetBtn: document.getElementById('openSheetBtn'),
  historyList: document.getElementById('historyList'),

  appFooter: document.getElementById('appFooter'),
  toast: document.getElementById('toast'),
};

let toastTimer = null;
function showToast(msg) {
  els.toast.textContent = msg;
  els.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove('show'), 2400);
}

function applyTheme(theme) {
  state.theme = theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', state.theme);
  els.themeToggle.textContent = state.theme === 'dark' ? '🌙' : '☀️';
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', state.theme === 'dark' ? '#0b1220' : '#f1f5f9');
  localStorage.setItem(STORAGE_KEYS.theme, state.theme);
}

function switchTab(tabName) {
  document.querySelectorAll('.tab').forEach((btn) => {
    const active = btn.dataset.tab === tabName;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `tab-${tabName}`);
  });
}

function tryLoadFromHash() {
  const hash = window.location.hash || '';
  if (!hash.startsWith('#s=')) return;
  try {
    const data = decodeSharePayload(hash.slice(3));
    if (data && Array.isArray(data.participants)) {
      state.session = data;
      state.openedFromShare = true;
      els.sharedBanner.classList.remove('hidden');
    }
  } catch {
    // Ignore invalid hash
  }
}

async function fetchConfig() {
  try {
    const res = await fetch('./config.json', { cache: 'no-cache' });
    if (!res.ok) return;
    const remote = await res.json();
    if (remote && remote.tariff) {
      state.config = {
        ...DEFAULT_CONFIG,
        ...remote,
        generator: { ...DEFAULT_CONFIG.generator, ...(remote.generator || {}) },
        tariff: { ...DEFAULT_CONFIG.tariff, ...(remote.tariff || {}) },
        links: { ...DEFAULT_CONFIG.links, ...(remote.links || {}) },
      };
      localStorage.setItem(STORAGE_KEYS.cachedConfig, JSON.stringify(state.config));
    }
  } catch {
    // Offline: keep cached config or defaults
  }
}

function normalizeHistoryRows(rows) {
  if (!Array.isArray(rows) || rows.length < 2) return [];
  const header = rows[0].map((h) => h.toLowerCase());
  const idx = (names) => header.findIndex((h) => names.some((n) => h.includes(n)));

  const iDate = idx(['дата', 'date']);
  const iNote = idx(['нотатка', 'note', 'коментар']);
  const iMin = idx(['хв', 'тривалість', 'min']);
  const iKwh = idx(['квт', 'kwh']);
  const iLiters = idx(['пальн', 'літр', 'liter']);
  const iMaint = idx(['то', 'maint']);
  const iTotal = idx(['сума', 'разом', 'total']);
  const iMembers = idx(['учасн', 'members']);

  return rows
    .slice(1)
    .map((r) => ({
      date: iDate >= 0 ? r[iDate] || '' : r[0] || '',
      note: iNote >= 0 ? r[iNote] || '' : '',
      durationMin: iMin >= 0 ? parseNumber(r[iMin], 0) : 0,
      totalKwh: iKwh >= 0 ? parseNumber(r[iKwh], 0) : 0,
      totalLiters: iLiters >= 0 ? parseNumber(r[iLiters], 0) : 0,
      totalMaintCost: iMaint >= 0 ? parseNumber(r[iMaint], 0) : 0,
      totalCost: iTotal >= 0 ? parseNumber(r[iTotal], 0) : 0,
      membersText: iMembers >= 0 ? r[iMembers] || '' : '',
    }))
    .filter((item) => item.date || item.totalCost > 0);
}

async function fetchSharedHistory() {
  const csvUrl = state.config.links?.historyCsvUrl;
  if (csvUrl) {
    try {
      const res = await fetch(csvUrl, { cache: 'no-cache' });
      if (res.ok) {
        const text = await res.text();
        state.history = normalizeHistoryRows(parseCSV(text));
        state.historySource = 'sheet';
        renderHistory();
        return;
      }
    } catch {
      // Fallback below
    }
  }

  try {
    const res = await fetch('./history.json', { cache: 'no-cache' });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data)) {
        state.history = data;
        state.historySource = 'repo';
      }
    }
  } catch {
    state.history = [];
  }
  renderHistory();
}

function renderTariffInfo() {
  const gen = state.config.generator;
  const t = state.config.tariff;
  const eco = resolveRates(t, 'eco');
  const norm = resolveRates(t, 'normal');
  const cur = eco.currency;

  els.generatorSubtitle.textContent = `${gen.name} · ${gen.ratedKw.toFixed(1)} кВт ном. (${gen.maxKw.toFixed(1)} макс.)`;
  els.configMetaLabel.textContent = `v${state.config.version} · ${state.config.updatedAt}`;
  els.appFooter.textContent = `v${state.config.version} · Працює офлайн · Тарифи й історія зі спільного джерела`;

  els.roRateAEco.textContent = eco.rateA.toFixed(1);
  els.roRateAEcoSub.textContent = `${cur}/год (${eco.idleCostPerHour.toFixed(1)} пальне + ${eco.maintPerHour.toFixed(1)} ТО)`;
  els.roRateANorm.textContent = norm.rateA.toFixed(1);
  els.roRateANormSub.textContent = `${cur}/год (${norm.idleCostPerHour.toFixed(1)} пальне + ${norm.maintPerHour.toFixed(1)} ТО)`;
  els.roRateB.textContent = eco.rateB.toFixed(1);
  els.roRateBSub.textContent = `${cur}/кВт·год (${eco.loadLpk.toFixed(2)} л × ${eco.fuelPrice} ${cur})`;

  const estBadge = t.isEstimated ? ' (орієнтир до заміру)' : ' (відкалібровано)';
  const rows = [
    ['Бензин', `${t.fuelLabel} · ${eco.fuelPrice} ${cur}/л`],
    ['Фонд ТО', `${eco.maintPerHour.toFixed(1)} ${cur}/год (${t.maintNote})`],
    ['Холостий хід (ECO)', `${eco.idleLph.toFixed(2)} л/год${estBadge}`],
    ['Холостий хід (Звичайний)', `${norm.idleLph.toFixed(2)} л/год${estBadge}`],
    ['Витрата на навантаження', `${eco.loadLpk.toFixed(2)} л/кВт·год`],
    ['ККД зарядки станцій', `${Math.round(eco.efficiency * 100)}% (для режиму «Станція %»)`],
  ];

  els.tariffBreakdownList.innerHTML = rows
    .map(
      ([k, v]) =>
        `<div class="kv-row"><span class="kv-key">${escapeHtml(k)}</span><span class="kv-val mono">${escapeHtml(v)}</span></div>`
    )
    .join('');

  const memo = [
    `Бак: ${gen.tankLiters} л · пальне: ${t.fuelLabel} (не нижче А-92)`,
    `Олива: ${gen.oilType}, картер ~${gen.oilVolumeLiters} л`,
    `Обкатка: перші ${gen.breakInHours} год (до 50–60% потужності, ECO OFF), потім перша заміна оливи`,
    `Далі заміна оливи кожні ${gen.oilChangeIntervalHours} мотогодин · свічка ${gen.sparkPlug}`,
    'Запуск і зупинка без навантаження; встановлювати лише на відкритому повітрі (1.5–2 м від стін/вікон)',
  ];
  els.generatorMemoList.innerHTML = memo.map((line) => `<li>${escapeHtml(line)}</li>`).join('');

  const tgUrl = state.config.links?.telegramGroup;
  if (tgUrl) {
    els.telegramGroupLink.href = tgUrl;
    els.telegramGroupLink.classList.remove('hidden');
  } else {
    els.telegramGroupLink.classList.add('hidden');
  }

  const sheetUrl = state.config.links?.historySheetView;
  if (sheetUrl) {
    els.openSheetBtn.href = sheetUrl;
    els.openSheetBtn.classList.remove('hidden');
  } else {
    els.openSheetBtn.classList.add('hidden');
  }
}

function syncSessionInputs() {
  els.sessionDate.value = state.session.date || todayISO();
  els.sessionNote.value = state.session.note || '';
  const totalMin = Math.max(1, Math.round(parseNumber(state.session.durationMin, 120)));
  els.sessionHours.value = String(Math.floor(totalMin / 60));
  els.sessionMinutes.value = String(totalMin % 60);
  els.durationTotalLabel.textContent = formatDuration(totalMin);

  const ecoMode = state.session.ecoMode === 'normal' ? 'normal' : 'eco';
  document.querySelectorAll('[data-eco-mode]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.ecoMode === ecoMode);
  });

  document.querySelectorAll('[data-time-mode]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.timeMode === state.session.timeMode);
  });

  const ecoLabel = ecoMode === 'eco' ? 'ECO' : 'Звичайний';
  els.modeHint.textContent =
    state.session.timeMode === 'same' ? `Усі разом · ${ecoLabel}` : `Поінтервально · ${ecoLabel}`;

  if (state.session.timeMode === 'same') {
    els.timeModeHelp.innerHTML =
      'Усі підключені протягом усієї сесії. Холостий хід + ТО ділиться порівну: <code>a × год ÷ к-сть людей</code>.';
  } else {
    els.timeModeHelp.innerHTML =
      'Вкажіть хвилини <code>з</code> і <code>до</code> від старту. На кожному проміжку <code>a</code> ділиться лише між підключеними.';
  }
}

function renderParticipantsDOM() {
  const durationMin = Math.max(1, Math.round(parseNumber(state.session.durationMin, 120)));
  const isIntervals = state.session.timeMode === 'intervals';

  els.participantsList.innerHTML = '';

  if (state.session.participants.length === 0) {
    els.participantsList.innerHTML =
      '<div class="empty-state">Додайте учасника або натисніть пресет нижче.</div>';
    return;
  }

  state.session.participants.forEach((p, idx) => {
    const card = document.createElement('div');
    card.className = 'participant-card';
    card.dataset.id = p.id;

    let inputsHtml = '';
    if (p.inputMode === 'power') {
      inputsHtml = `
        <label class="field">
          <span>Середня потужність зарядки (Вт)</span>
          <input type="text" data-field="watts" inputmode="numeric" autocomplete="off" value="${escapeHtml(p.watts)}">
        </label>
      `;
    } else if (p.inputMode === 'station') {
      inputsHtml = `
        <div class="grid-3">
          <label class="field">
            <span>Ємність (Вт·год)</span>
            <input type="text" data-field="capacityWh" inputmode="numeric" autocomplete="off" value="${escapeHtml(p.capacityWh)}">
          </label>
          <label class="field">
            <span>Було (%)</span>
            <input type="text" data-field="fromPct" inputmode="numeric" autocomplete="off" value="${escapeHtml(p.fromPct)}">
          </label>
          <label class="field">
            <span>Стало (%)</span>
            <input type="text" data-field="toPct" inputmode="numeric" autocomplete="off" value="${escapeHtml(p.toPct)}">
          </label>
        </div>
      `;
    } else {
      inputsHtml = `
        <label class="field">
          <span>Покази ватметра (кВт·год)</span>
          <input type="text" data-field="kwh" inputmode="decimal" autocomplete="off" value="${escapeHtml(p.kwh)}">
        </label>
      `;
    }

    const intervalHtml = isIntervals
      ? `
        <div class="interval-row grid-2">
          <label class="field">
            <span>З (хв від старту)</span>
            <input type="text" data-field="startMin" inputmode="numeric" autocomplete="off" value="${clamp(parseNumber(p.startMin, 0), 0, durationMin)}">
          </label>
          <label class="field">
            <span>До (хв від старту)</span>
            <input type="text" data-field="endMin" inputmode="numeric" autocomplete="off" value="${clamp(parseNumber(p.endMin, durationMin), 0, durationMin)}">
          </label>
        </div>
      `
      : '';

    card.innerHTML = `
      <div class="participant-top">
        <input type="text" class="participant-name" data-field="name" value="${escapeHtml(p.name)}" placeholder="Учасник ${idx + 1}">
        <button type="button" class="remove-btn" data-action="remove" title="Видалити" aria-label="Видалити учасника">×</button>
      </div>
      <div class="mode-pills" role="group" aria-label="Спосіб вводу">
        <button type="button" class="mode-pill ${p.inputMode === 'meter' ? 'active' : ''}" data-action="mode" data-mode="meter">Ватметр</button>
        <button type="button" class="mode-pill ${p.inputMode === 'power' ? 'active' : ''}" data-action="mode" data-mode="power">Вт × час</button>
        <button type="button" class="mode-pill ${p.inputMode === 'station' ? 'active' : ''}" data-action="mode" data-mode="station">Станція %</button>
      </div>
      ${inputsHtml}
      ${intervalHtml}
      <div class="participant-result">
        <div>
          <div class="p-breakdown mono" data-out="breakdown"></div>
          <div class="p-savings mono" data-out="savings"></div>
        </div>
        <div class="p-cost mono" data-out="cost"></div>
      </div>
    `;

    els.participantsList.appendChild(card);
  });
}

function updateCalculatedUI() {
  const res = calculateSession(state.config.tariff, state.session);
  const cur = res.currency;
  const ratedKw = state.config.generator.ratedKw || 5.0;
  const maxKw = state.config.generator.maxKw || 5.5;

  els.stripRateA.textContent = `${res.rateA.toFixed(1)} ${cur}/год`;
  els.stripRateB.textContent = `${res.rateB.toFixed(1)} ${cur}/кВт·год`;

  els.participantsCountLabel.textContent = `${res.items.length} учасн.`;
  els.durationTotalLabel.textContent = formatDuration(res.durationMin);

  const displayKw = res.isIntervals ? res.peakKw : res.avgKwOverall;
  const pct = clamp((displayKw / maxKw) * 100, 0, 100);
  els.loadBar.style.width = `${pct.toFixed(1)}%`;
  els.loadValueLabel.textContent = res.isIntervals
    ? `пік ~${displayKw.toFixed(2)} кВт`
    : `~${displayKw.toFixed(2)} кВт`;

  let barColor = 'var(--green)';
  let advice = '';
  if (displayKw <= 0.01) {
    barColor = 'var(--muted)';
    advice = 'Додайте учасників або їхні кВт·год, щоб оцінити навантаження.';
  } else if (displayKw < 1.5) {
    barColor = 'var(--yellow)';
    advice = 'Мале навантаження (<30%): вигідніше доєднати ще станції, щоб ділити холостий хід.';
  } else if (displayKw <= 4.2) {
    barColor = 'var(--green)';
    advice = `Оптимальна зона роботи ${state.config.generator.name} (30–84% номіналу).`;
  } else if (displayKw <= ratedKw) {
    barColor = 'var(--orange)';
    advice = `Високе навантаження (84–100% номіналу). Не перевищуйте ${ratedKw.toFixed(1)} кВт одночасно.`;
  } else {
    barColor = 'var(--red)';
    advice = `Перевищено номінал ${ratedKw.toFixed(1)} кВт! Зменште потужність зарядки в додатках станцій.`;
  }
  els.loadBar.style.backgroundColor = barColor;
  els.loadAdvice.textContent = advice;
  els.loadAdvice.style.color = barColor === 'var(--muted)' ? 'var(--muted)' : barColor;

  for (const it of res.items) {
    const card = els.participantsList.querySelector(`[data-id="${CSS.escape(it.participant.id)}"]`);
    if (!card) continue;

    const br = card.querySelector('[data-out="breakdown"]');
    const sv = card.querySelector('[data-out="savings"]');
    const cs = card.querySelector('[data-out="cost"]');

    const timeTag = res.isIntervals ? `${formatTimeOffset(it.startMin)}–${formatTimeOffset(it.endMin)} · ` : '';
    br.textContent = `${timeTag}${it.kwh.toFixed(2)} кВт·год · двигун+ТО ${it.fixedCost.toFixed(1)} + спожив. ${it.varCost.toFixed(1)} ${cur}`;

    if (it.savings >= 0.5) {
      sv.textContent = `Наодинці було б ~${it.soloCost.toFixed(0)} ${cur} (економія ~${it.savings.toFixed(0)} ${cur})`;
    } else if (res.items.length === 1) {
      sv.textContent = 'Зарядка наодинці — весь холостий хід на 1 людині';
    } else {
      sv.textContent = '';
    }

    cs.textContent = `${it.totalCost.toFixed(1)} ${cur}`;
  }

  els.summaryTotal.textContent = `${res.totalCost.toFixed(1)} ${cur}`;
  els.summaryPerKwh.textContent =
    res.avgCostPerKwh !== null ? `${res.avgCostPerKwh.toFixed(1)} ${cur}/кВт·год` : `— ${cur}/кВт·год`;
  els.summaryFuel.textContent = `${res.totalLiters.toFixed(2)} л · ${res.totalFuelCost.toFixed(0)} ${cur}`;
  els.summaryMaint.textContent = `${res.totalMaintCost.toFixed(1)} ${cur}`;
  els.summaryKwh.textContent = `${res.totalKwh.toFixed(2)} кВт·год`;
  els.summaryUnused.textContent = formatDuration(res.unusedMinutes);

  if (res.unusedMinutes > 0 && res.items.length > 0) {
    els.participantsWarning.classList.remove('hidden');
    els.participantsWarning.textContent = `Увага: ${formatDuration(res.unusedMinutes)} генератор працював без підключених станцій (${res.unusedFixedCost.toFixed(1)} ${cur} не розподілено).`;
  } else if (res.items.length === 0) {
    els.participantsWarning.classList.remove('hidden');
    els.participantsWarning.textContent = 'Немає учасників — додайте станції для розподілу витрат.';
  } else {
    els.participantsWarning.classList.add('hidden');
  }

  if (!res.isIntervals && res.items.length > 0) {
    els.explainBody.innerHTML = `
      <div><code>a</code> = ${res.idleLph.toFixed(2)} л/год × ${res.fuelPrice} ${cur} + ${res.maintPerHour.toFixed(1)} ТО = <strong>${res.rateA.toFixed(1)} ${cur}/год</strong></div>
      <div><code>b</code> = ${res.loadLpk.toFixed(2)} л/кВт·год × ${res.fuelPrice} ${cur} = <strong>${res.rateB.toFixed(1)} ${cur}/кВт·год</strong></div>
      <div style="margin-top:6px;">Для кожного: <code>(${res.rateA.toFixed(1)} × ${res.sessionHours.toFixed(2)} год ÷ ${res.items.length}) + (${res.rateB.toFixed(1)} × кВт·год)</code></div>
      <div>Фіксована частина на кожного: <strong>${((res.rateA * res.sessionHours) / res.items.length).toFixed(1)} ${cur}</strong>.</div>
      <div class="muted" style="margin-top:4px;">Сума заокруглених значень може відрізнятись від «Разом» на ±0.1–0.2 ${cur}.</div>
    `;
  } else if (res.isIntervals && res.segments.length > 0) {
    const lines = res.segments
      .map((s) => {
        const who = s.count === 0 ? 'ніхто не підключений' : `${s.count} учасн.`;
        return `<li>${formatTimeOffset(s.t1)}–${formatTimeOffset(s.t2)} (${who}): <strong>${s.fixed.toFixed(1)} ${cur}</strong></li>`;
      })
      .join('');
    els.explainBody.innerHTML = `
      <div><code>a</code> = <strong>${res.rateA.toFixed(1)} ${cur}/год</strong>, <code>b</code> = <strong>${res.rateB.toFixed(1)} ${cur}/кВт·год</strong></div>
      <ul style="margin:6px 0 0;padding-left:18px;">${lines}</ul>
    `;
  } else {
    els.explainBody.textContent = 'Додайте учасників, щоб побачити детальну формулу.';
  }
}

function renderHistory() {
  const cur = state.config.tariff.currency || 'грн';
  els.historyCount.textContent = String(state.history.length);
  els.historySourceLabel.textContent =
    state.historySource === 'sheet' ? 'Google Таблиця · перегляд' : 'спільний журнал · перегляд';

  let totalLiters = 0;
  let totalKwh = 0;
  let totalMaint = 0;
  for (const h of state.history) {
    totalLiters += parseNumber(h.totalLiters, 0);
    totalKwh += parseNumber(h.totalKwh, 0);
    totalMaint += parseNumber(h.totalMaintCost, 0);
  }

  els.histSessions.textContent = String(state.history.length);
  els.histLiters.textContent = `${totalLiters.toFixed(1)} л`;
  els.histKwh.textContent = totalKwh.toFixed(1);
  els.histMaint.textContent = `${totalMaint.toFixed(0)} ${cur}`;

  if (state.history.length === 0) {
    els.historyList.innerHTML = `
      <div class="empty-state">
        Спільна історія поки порожня.<br>
        Адміністратор може підключити Google Таблицю в <code>config.json</code> або додавати записи в <code>history.json</code>.
      </div>
    `;
    return;
  }

  els.historyList.innerHTML = state.history
    .map((h) => {
      const noteStr = h.note ? ` · ${escapeHtml(h.note)}` : '';
      const membersLine = h.membersText
        ? escapeHtml(h.membersText)
        : Array.isArray(h.participants)
          ? h.participants
              .map((p) => `${escapeHtml(p.name)}: ${parseNumber(p.cost).toFixed(1)} ${escapeHtml(cur)}`)
              .join(' · ')
          : '';
      return `
        <div class="history-item">
          <div class="history-top">
            <div>
              <div class="history-title">${escapeHtml(h.date)}${noteStr}</div>
              <div class="history-meta mono">${formatDuration(h.durationMin)} · ${parseNumber(h.totalKwh).toFixed(2)} кВт·год · ~${parseNumber(h.totalLiters).toFixed(2)} л · ТО ${parseNumber(h.totalMaintCost).toFixed(0)} ${escapeHtml(cur)}</div>
            </div>
            <div class="history-amount mono">${parseNumber(h.totalCost).toFixed(1)} ${escapeHtml(cur)}</div>
          </div>
          ${membersLine ? `<div class="history-members">${membersLine}</div>` : ''}
        </div>
      `;
    })
    .join('');
}

async function copyText(text, successMsg) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(successMsg);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    showToast(successMsg);
  }
}

function bindEvents() {
  els.themeToggle.addEventListener('click', () => {
    applyTheme(state.theme === 'dark' ? 'light' : 'dark');
  });

  document.querySelectorAll('.tab').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  document.querySelectorAll('[data-goto-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.gotoTab));
  });

  els.reloadAppBtn.addEventListener('click', () => {
    if (state.waitingWorker) {
      state.waitingWorker.postMessage({ type: 'SKIP_WAITING' });
    } else {
      window.location.reload();
    }
  });

  els.dismissSharedBtn.addEventListener('click', () => {
    els.sharedBanner.classList.add('hidden');
    state.openedFromShare = false;
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
    saveSession();
    showToast('Розрахунок збережено як поточну сесію');
  });

  els.sessionDate.addEventListener('input', (e) => {
    state.session.date = e.target.value;
    saveSession();
  });

  els.sessionNote.addEventListener('input', (e) => {
    state.session.note = e.target.value;
    saveSession();
  });

  function updateDurationFromInputs() {
    const h = Math.max(0, Math.floor(parseNumber(els.sessionHours.value, 0)));
    const m = clamp(Math.floor(parseNumber(els.sessionMinutes.value, 0)), 0, 59);
    const total = Math.max(5, h * 60 + m);
    state.session.durationMin = total;
    for (const p of state.session.participants) {
      if (state.session.timeMode === 'same') {
        p.startMin = 0;
        p.endMin = total;
      } else {
        p.startMin = clamp(parseNumber(p.startMin, 0), 0, total);
        p.endMin = clamp(parseNumber(p.endMin, total), p.startMin, total);
      }
    }
    saveSession();
    updateCalculatedUI();
  }

  els.sessionHours.addEventListener('input', updateDurationFromInputs);
  els.sessionMinutes.addEventListener('input', updateDurationFromInputs);

  document.querySelectorAll('[data-duration]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const total = parseNumber(btn.dataset.duration, 120);
      state.session.durationMin = total;
      for (const p of state.session.participants) {
        if (state.session.timeMode === 'same') {
          p.startMin = 0;
          p.endMin = total;
        } else {
          p.endMin = Math.min(total, Math.max(parseNumber(p.startMin, 0), parseNumber(p.endMin, total)));
        }
      }
      syncSessionInputs();
      saveSession();
      renderParticipantsDOM();
      updateCalculatedUI();
    });
  });

  document.querySelectorAll('[data-eco-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.session.ecoMode = btn.dataset.ecoMode === 'normal' ? 'normal' : 'eco';
      syncSessionInputs();
      saveSession();
      updateCalculatedUI();
    });
  });

  document.querySelectorAll('[data-time-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.timeMode;
      state.session.timeMode = mode;
      const total = Math.max(1, Math.round(parseNumber(state.session.durationMin, 120)));
      for (const p of state.session.participants) {
        if (mode === 'same') {
          p.startMin = 0;
          p.endMin = total;
        } else if (parseNumber(p.endMin, 0) <= parseNumber(p.startMin, 0)) {
          p.startMin = 0;
          p.endMin = total;
        }
      }
      syncSessionInputs();
      saveSession();
      renderParticipantsDOM();
      updateCalculatedUI();
    });
  });

  els.addParticipantBtn.addEventListener('click', () => {
    const idx = state.session.participants.length + 1;
    const total = Math.max(1, Math.round(parseNumber(state.session.durationMin, 120)));
    state.session.participants.push({
      id: makeId(),
      name: `Сусід ${idx}`,
      inputMode: 'meter',
      kwh: '0.6',
      watts: '300',
      capacityWh: '512',
      fromPct: '0',
      toPct: '100',
      startMin: 0,
      endMin: total,
    });
    saveSession();
    renderParticipantsDOM();
    updateCalculatedUI();
  });

  document.querySelectorAll('[data-preset-wh]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const wh = Math.round(parseNumber(btn.dataset.presetWh, 512));
      const w = Math.round(parseNumber(btn.dataset.presetW, 300));
      const eff = clamp(parseNumber(state.config.tariff.efficiency, 85), 50, 100) / 100;
      const kwhEst = (wh / (eff * 1000)).toFixed(2);
      const total = Math.max(1, Math.round(parseNumber(state.session.durationMin, 120)));
      state.session.participants.push({
        id: makeId(),
        name: `Станція ${wh} Вт·год`,
        inputMode: 'station',
        kwh: kwhEst,
        watts: String(w),
        capacityWh: String(wh),
        fromPct: '0',
        toPct: '100',
        startMin: 0,
        endMin: total,
      });
      saveSession();
      renderParticipantsDOM();
      updateCalculatedUI();
      showToast(`Додано пресет ${wh} Вт·год`);
    });
  });

  els.participantsList.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const card = btn.closest('.participant-card');
    if (!card) return;
    const id = card.dataset.id;
    const p = state.session.participants.find((x) => x.id === id);
    if (!p) return;

    if (btn.dataset.action === 'remove') {
      state.session.participants = state.session.participants.filter((x) => x.id !== id);
      saveSession();
      renderParticipantsDOM();
      updateCalculatedUI();
    } else if (btn.dataset.action === 'mode') {
      p.inputMode = btn.dataset.mode;
      saveSession();
      renderParticipantsDOM();
      updateCalculatedUI();
    }
  });

  els.participantsList.addEventListener('input', (e) => {
    const input = e.target;
    const field = input.dataset?.field;
    if (!field) return;
    const card = input.closest('.participant-card');
    if (!card) return;
    const p = state.session.participants.find((x) => x.id === card.dataset.id);
    if (!p) return;

    p[field] = input.value;
    saveSession();
    updateCalculatedUI();
  });

  els.copyReportBtn.addEventListener('click', () => {
    const res = calculateSession(state.config.tariff, state.session);
    copyText(buildReportText(state.session, res), 'Звіт скопійовано для чату!');
  });

  els.shareLinkBtn.addEventListener('click', () => {
    const encoded = encodeSharePayload(state.session);
    const base = window.location.href.split('#')[0];
    copyText(`${base}#s=${encoded}`, 'Посилання скопійовано!');
  });
}

function registerServiceWorker() {
  if (
    !('serviceWorker' in navigator) ||
    !(location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')
  ) {
    return;
  }

  let refreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (refreshing) return;
    refreshing = true;
    window.location.reload();
  });

  navigator.serviceWorker
    .register('./sw.js')
    .then((reg) => {
      if (reg.waiting) {
        state.waitingWorker = reg.waiting;
        els.updateBanner.classList.remove('hidden');
      }
      reg.addEventListener('updatefound', () => {
        const nw = reg.installing;
        if (!nw) return;
        nw.addEventListener('statechange', () => {
          if (nw.state === 'installed' && navigator.serviceWorker.controller) {
            state.waitingWorker = nw;
            els.updateBanner.classList.remove('hidden');
          }
        });
      });
    })
    .catch(() => {});
}

async function init() {
  applyTheme(state.theme);
  tryLoadFromHash();
  renderTariffInfo();
  syncSessionInputs();
  renderParticipantsDOM();
  updateCalculatedUI();
  bindEvents();

  await fetchConfig();
  renderTariffInfo();
  updateCalculatedUI();
  await fetchSharedHistory();
  registerServiceWorker();
}

init();
