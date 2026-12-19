/**
 * Pure calculation & serialization module for the shared generator calculator.
 * Zero DOM dependencies — safe to import in both browser ES modules and Node tests.
 */

export const DEFAULT_CONFIG = {
  version: '1.0.0',
  updatedAt: '2026-12-19',
  generator: {
    name: 'BISON BS6250iE',
    ratedKw: 5.0,
    maxKw: 5.5,
    tankLiters: 11,
    oilType: 'SAE 10W-30 / 10W-40 4T',
    oilVolumeLiters: 0.7,
    sparkPlug: 'F6RTC / F7RTC',
    breakInHours: '5–10',
    oilChangeIntervalHours: '25–50',
  },
  tariff: {
    currency: 'грн',
    fuelLabel: 'А-95',
    fuelPrice: 77,
    maintPerHour: 8,
    maintNote: '1 л оливи на 50 год + запас на свічки та інфляцію',
    idleLphEco: 0.60,
    idleLphNormal: 0.91,
    loadLpk: 0.37,
    efficiency: 85,
    isEstimated: true,
  },
  links: {
    telegramGroup: '',
    historySheetView: '',
    historyCsvUrl: '',
  },
};

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/**
 * Parses numbers cleanly, supporting Ukrainian decimal commas ("0,6" -> 0.6)
 * and stripping spaces/non-breaking spaces.
 */
export function parseNumber(value, fallback = 0) {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : fallback;
  }
  if (typeof value === 'string') {
    const normalized = value.trim().replace(/\s+/g, '').replace(',', '.');
    if (normalized === '') return fallback;
    const parsed = Number(normalized);
    return Number.isFinite(parsed) ? parsed : fallback;
  }
  return fallback;
}

export function formatDuration(totalMinutes) {
  const m = Math.max(0, Math.round(parseNumber(totalMinutes, 0)));
  const h = Math.floor(m / 60);
  const rem = m % 60;
  if (h === 0) return `${rem} хв`;
  if (rem === 0) return `${h} год`;
  return `${h} год ${rem} хв`;
}

export function formatTimeOffset(minutes) {
  const m = Math.max(0, Math.round(parseNumber(minutes, 0)));
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return `${String(h).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

/**
 * Resolves effective tariff numbers for a chosen generator profile ('eco' | 'normal').
 */
export function resolveRates(tariffConfig, ecoMode = 'eco') {
  const t = { ...DEFAULT_CONFIG.tariff, ...(tariffConfig || {}) };
  const fuelPrice = Math.max(0, parseNumber(t.fuelPrice, 77));
  const maintPerHour = Math.max(0, parseNumber(t.maintPerHour, 8));
  const idleLph = Math.max(
    0,
    parseNumber(ecoMode === 'normal' ? t.idleLphNormal : t.idleLphEco, ecoMode === 'normal' ? 0.91 : 0.60)
  );
  const loadLpk = Math.max(0, parseNumber(t.loadLpk, 0.37));
  const efficiency = clamp(parseNumber(t.efficiency, 85), 50, 100) / 100;

  const idleCostPerHour = idleLph * fuelPrice;
  const rateA = idleCostPerHour + maintPerHour;
  const rateB = loadLpk * fuelPrice;

  return {
    currency: t.currency || 'грн',
    fuelLabel: t.fuelLabel || 'А-95',
    fuelPrice,
    maintPerHour,
    idleLph,
    loadLpk,
    efficiency,
    idleCostPerHour,
    rateA,
    rateB,
    ecoMode: ecoMode === 'normal' ? 'normal' : 'eco',
  };
}

/**
 * Computes the complete session breakdown under the two-part tariff model:
 *   Participant cost = (a * hours / activeCount) + (b * kWh)
 * Supports both simultaneous ("same") and staggered ("intervals") modes.
 */
export function calculateSession(tariffConfig, session) {
  const ecoMode = session?.ecoMode === 'normal' ? 'normal' : 'eco';
  const rates = resolveRates(tariffConfig, ecoMode);
  const durationMin = Math.max(1, Math.round(parseNumber(session?.durationMin, 60)));
  const sessionHours = durationMin / 60;
  const isIntervals = session?.timeMode === 'intervals';
  const participants = Array.isArray(session?.participants) ? session.participants : [];

  const items = participants.map((p) => {
    const startMin = isIntervals ? clamp(parseNumber(p.startMin, 0), 0, durationMin) : 0;
    const endMin = isIntervals ? clamp(parseNumber(p.endMin, durationMin), startMin, durationMin) : durationMin;
    const activeMin = Math.max(0, endMin - startMin);
    const activeHours = activeMin / 60;

    let kwh = 0;
    if (p.inputMode === 'power') {
      const watts = Math.max(0, parseNumber(p.watts, 0));
      kwh = (watts * activeHours) / 1000;
    } else if (p.inputMode === 'station') {
      const cap = Math.max(0, parseNumber(p.capacityWh, 0));
      const fromPct = clamp(parseNumber(p.fromPct, 0), 0, 100);
      const toPct = clamp(parseNumber(p.toPct, 100), fromPct, 100);
      kwh = (cap * ((toPct - fromPct) / 100)) / (rates.efficiency * 1000);
    } else {
      kwh = Math.max(0, parseNumber(p.kwh, 0));
    }

    const avgKw = activeHours > 0 ? kwh / activeHours : 0;

    return {
      participant: p,
      startMin,
      endMin,
      activeMin,
      activeHours,
      kwh,
      avgKw,
      fixedCost: 0,
      idleFuelCost: 0,
      maintCost: 0,
      varCost: kwh * rates.rateB,
      varLiters: kwh * rates.loadLpk,
      totalCost: 0,
      soloCost: 0,
      savings: 0,
    };
  });

  let unusedMinutes = 0;
  let unusedFixedCost = 0;
  let peakKw = 0;
  const segments = [];

  if (items.length === 0) {
    unusedMinutes = durationMin;
    unusedFixedCost = rates.rateA * sessionHours;
  } else if (!isIntervals) {
    const activeCount = items.length;
    const fixedTotal = rates.rateA * sessionHours;
    const idleTotal = rates.idleCostPerHour * sessionHours;
    const maintTotal = rates.maintPerHour * sessionHours;
    peakKw = items.reduce((acc, it) => acc + it.avgKw, 0);

    for (const it of items) {
      it.fixedCost = fixedTotal / activeCount;
      it.idleFuelCost = idleTotal / activeCount;
      it.maintCost = maintTotal / activeCount;
      it.totalCost = it.fixedCost + it.varCost;
      it.soloCost = rates.rateA * sessionHours + it.varCost;
      it.savings = Math.max(0, it.soloCost - it.totalCost);
    }
  } else {
    const pointSet = new Set([0, durationMin]);
    for (const it of items) {
      pointSet.add(it.startMin);
      pointSet.add(it.endMin);
    }
    const points = Array.from(pointSet).sort((a, b) => a - b);

    for (let i = 0; i < points.length - 1; i++) {
      const t1 = points[i];
      const t2 = points[i + 1];
      const dtMin = t2 - t1;
      if (dtMin <= 0) continue;
      const dtHours = dtMin / 60;

      const active = items.filter((it) => it.startMin <= t1 && it.endMin >= t2 && it.activeMin > 0);
      const segFixed = rates.rateA * dtHours;

      if (active.length === 0) {
        unusedMinutes += dtMin;
        unusedFixedCost += segFixed;
        segments.push({ t1, t2, count: 0, kw: 0, fixed: segFixed });
        continue;
      }

      const segIdle = rates.idleCostPerHour * dtHours;
      const segMaint = rates.maintPerHour * dtHours;
      const segKw = active.reduce((acc, it) => acc + it.avgKw, 0);
      if (segKw > peakKw) peakKw = segKw;

      for (const it of active) {
        it.fixedCost += segFixed / active.length;
        it.idleFuelCost += segIdle / active.length;
        it.maintCost += segMaint / active.length;
      }

      segments.push({ t1, t2, count: active.length, kw: segKw, fixed: segFixed });
    }

    for (const it of items) {
      it.totalCost = it.fixedCost + it.varCost;
      it.soloCost = rates.rateA * it.activeHours + it.varCost;
      it.savings = Math.max(0, it.soloCost - it.totalCost);
    }
  }

  const totalKwh = items.reduce((acc, it) => acc + it.kwh, 0);
  const totalLiters = rates.idleLph * sessionHours + rates.loadLpk * totalKwh;
  const totalFuelCost = totalLiters * rates.fuelPrice;
  const totalMaintCost = rates.maintPerHour * sessionHours;
  const totalCost = totalFuelCost + totalMaintCost;
  const avgKwOverall = sessionHours > 0 ? totalKwh / sessionHours : 0;
  const avgCostPerKwh = totalKwh > 0 ? totalCost / totalKwh : null;

  return {
    ...rates,
    durationMin,
    sessionHours,
    isIntervals,
    items,
    segments,
    unusedMinutes,
    unusedFixedCost,
    totalKwh,
    totalLiters,
    totalFuelCost,
    totalMaintCost,
    totalCost,
    avgKwOverall,
    peakKw,
    avgCostPerKwh,
  };
}

/**
 * Formats a clean Telegram/Viber-ready summary message for the session.
 */
export function buildReportText(session, res) {
  const cur = res.currency || 'грн';
  const titleParts = [`⚡ Зарядка від генератора (${session.date || ''})`];
  if (session.note && session.note.trim()) {
    titleParts.push(`— ${session.note.trim()}`);
  }

  const modeLabel = res.ecoMode === 'eco' ? 'ECO' : 'Звичайний';
  const lines = [
    titleParts.join(' '),
    `Час: ${formatDuration(res.durationMin)} | ${res.isIntervals ? 'поінтервально' : 'усі разом'} | ${modeLabel}`,
    `Тариф: a = ${res.rateA.toFixed(1)} ${cur}/год, b = ${res.rateB.toFixed(1)} ${cur}/кВт·год`,
    '',
  ];

  for (const it of res.items) {
    const name = (it.participant.name || 'Учасник').trim();
    const timeNote = res.isIntervals ? ` [${formatTimeOffset(it.startMin)}–${formatTimeOffset(it.endMin)}]` : '';
    lines.push(
      `• ${name}${timeNote}: ${it.totalCost.toFixed(1)} ${cur} (${it.kwh.toFixed(2)} кВт·год = двигун+ТО ${it.fixedCost.toFixed(1)} + спожив. ${it.varCost.toFixed(1)})`
    );
  }

  if (res.unusedMinutes > 0 && res.items.length > 0) {
    lines.push(`• Без навантаження (${formatDuration(res.unusedMinutes)}): ${res.unusedFixedCost.toFixed(1)} ${cur}`);
  }

  lines.push('');
  const avgStr = res.avgCostPerKwh !== null ? ` (~${res.avgCostPerKwh.toFixed(1)} ${cur}/кВт·год)` : '';
  lines.push(`Разом: ${res.totalCost.toFixed(1)} ${cur}${avgStr}`);
  lines.push(`Пальне: ~${res.totalLiters.toFixed(2)} л (${res.totalFuelCost.toFixed(0)} ${cur}) | Фонд ТО: ${res.totalMaintCost.toFixed(1)} ${cur}`);
  return lines.join('\n');
}

/**
 * UTF-8 safe Base64URL encoder/decoder for zero-backend URL hash sharing.
 */
export function encodeSharePayload(payload) {
  const json = JSON.stringify(payload);
  const bytes = new TextEncoder().encode(json);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeSharePayload(encoded) {
  const padded = String(encoded).replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const binary = atob(padded + '='.repeat(padLen));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}

/**
 * Parses a minimal RFC-4180 style CSV (for optional Google Sheets read-only history).
 */
export function parseCSV(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;
  const clean = String(text || '').replace(/^\uFEFF/, '');

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"' && clean[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && clean[i + 1] === '\n') i++;
      row.push(cell.trim());
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell.trim());
    if (row.some((c) => c !== '')) rows.push(row);
  }
  return rows;
}
