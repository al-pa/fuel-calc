import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  parseNumber,
  formatDuration,
  formatTimeOffset,
  resolveRates,
  calculateSession,
  buildReportText,
  encodeSharePayload,
  decodeSharePayload,
  parseCSV,
} from '../src/calc.js';

const config = JSON.parse(readFileSync(new URL('../config.json', import.meta.url), 'utf8'));

function assertClose(actual, expected, eps = 1e-6, msg) {
  assert.ok(Math.abs(actual - expected) <= eps, msg || `Expected ${actual} ≈ ${expected} (±${eps})`);
}

test('parseNumber supports dots, Ukrainian commas, spaces and fallbacks', () => {
  assert.equal(parseNumber('0.6'), 0.6);
  assert.equal(parseNumber('0,6'), 0.6);
  assert.equal(parseNumber(' 1 234,5 '), 1234.5);
  assert.equal(parseNumber('', 7), 7);
  assert.equal(parseNumber('abc', 3), 3);
  assert.equal(parseNumber(4.2, 0), 4.2);
});

test('formatDuration and formatTimeOffset format Ukrainian labels cleanly', () => {
  assert.equal(formatDuration(45), '45 хв');
  assert.equal(formatDuration(120), '2 год');
  assert.equal(formatDuration(150), '2 год 30 хв');
  assert.equal(formatTimeOffset(0), '00:00');
  assert.equal(formatTimeOffset(95), '01:35');
});

test('resolveRates calculates ECO and Normal rates from config.json', () => {
  const eco = resolveRates(config.tariff, 'eco');
  const norm = resolveRates(config.tariff, 'normal');

  assertClose(eco.rateA, 0.60 * 77 + 8); // 54.2
  assertClose(norm.rateA, 0.91 * 77 + 8); // 78.07
  assertClose(eco.rateB, 0.37 * 77); // 28.49
  assertClose(norm.rateB, 0.37 * 77);
});

test('simultaneous session matches agreed two-part formula example', () => {
  const res = calculateSession(config.tariff, {
    durationMin: 120,
    ecoMode: 'eco',
    timeMode: 'same',
    participants: [
      { name: 'Іван', inputMode: 'meter', kwh: '0,6' },
      { name: 'Олена', inputMode: 'meter', kwh: '1.2' },
      { name: 'Петро', inputMode: 'meter', kwh: '2.0' },
    ],
  });

  // (54.2 * 2 / 3) + (28.49 * 0.6) = 36.133333 + 17.094 = 53.227333
  assertClose(res.items[0].totalCost, 53.22733333333333, 1e-4);
  assert.equal(res.unusedMinutes, 0);

  const sumAllocated = res.items.reduce((acc, it) => acc + it.totalCost, 0) + res.unusedFixedCost;
  assertClose(sumAllocated, res.totalCost);
});

test('normal (break-in) mode applies higher idle rate', () => {
  const eco = calculateSession(config.tariff, {
    durationMin: 120,
    ecoMode: 'eco',
    timeMode: 'same',
    participants: [{ name: 'A', inputMode: 'meter', kwh: 1 }],
  });
  const norm = calculateSession(config.tariff, {
    durationMin: 120,
    ecoMode: 'normal',
    timeMode: 'same',
    participants: [{ name: 'A', inputMode: 'meter', kwh: 1 }],
  });

  assert.ok(norm.totalCost > eco.totalCost);
  assertClose(norm.items[0].totalCost, 78.07 * 2 + 28.49, 1e-4);
});

test('interval mode conserves total cost with overlaps and empty gaps', () => {
  const res = calculateSession(config.tariff, {
    durationMin: 180,
    ecoMode: 'eco',
    timeMode: 'intervals',
    participants: [
      { name: 'Іван', inputMode: 'power', watts: 500, startMin: 0, endMin: 60 },
      { name: 'Олена', inputMode: 'station', capacityWh: 1024, fromPct: 20, toPct: 100, startMin: 30, endMin: 150 },
    ],
  });

  // Gap is 150..180 (30 min)
  assert.equal(res.unusedMinutes, 30);
  assertClose(res.unusedFixedCost, 54.2 * 0.5);

  // Power input: 500 W * 1 h = 0.5 kWh
  assertClose(res.items[0].kwh, 0.5);
  // Station input: 1024 * 0.8 / (0.85 * 1000)
  assertClose(res.items[1].kwh, (1024 * 0.8) / 850);

  // First 30 min alone for Ivan, next 30 min split 50/50, then 90 min alone for Olena
  assertClose(res.items[0].fixedCost, 54.2 * 0.5 + (54.2 * 0.5) / 2);
  assertClose(res.items[1].fixedCost, (54.2 * 0.5) / 2 + 54.2 * 1.5);

  const sumAllocated = res.items.reduce((acc, it) => acc + it.totalCost, 0) + res.unusedFixedCost;
  assertClose(sumAllocated, res.totalCost);
});

test('empty participants list accounts all runtime as unused fixed cost', () => {
  const res = calculateSession(config.tariff, {
    durationMin: 60,
    ecoMode: 'eco',
    timeMode: 'same',
    participants: [],
  });
  assert.equal(res.unusedMinutes, 60);
  assertClose(res.unusedFixedCost, res.totalCost);
  assert.equal(res.avgCostPerKwh, null);
});

test('input clamping handles invalid negative/reversed station percentages', () => {
  const res = calculateSession(config.tariff, {
    durationMin: 60,
    ecoMode: 'eco',
    timeMode: 'same',
    participants: [
      { name: 'X', inputMode: 'station', capacityWh: 1000, fromPct: 80, toPct: 20 },
      { name: 'Y', inputMode: 'meter', kwh: -5 },
    ],
  });
  assert.equal(res.items[0].kwh, 0);
  assert.equal(res.items[1].kwh, 0);
  assert.equal(res.totalKwh, 0);
});

test('share URL payload round-trips Ukrainian text safely', () => {
  const session = {
    date: '2026-12-19',
    note: 'Вечірня зарядка ⚡',
    durationMin: 120,
    ecoMode: 'eco',
    timeMode: 'same',
    participants: [{ id: 'p1', name: 'Іван (кв. 12)', inputMode: 'meter', kwh: '0,6' }],
  };
  const encoded = encodeSharePayload(session);
  assert.ok(!/[+/=]/.test(encoded), 'Encoded hash must be URL-safe');
  assert.deepEqual(decodeSharePayload(encoded), session);
});

test('buildReportText includes key Ukrainian summary lines', () => {
  const session = {
    date: '2026-12-19',
    note: 'Тест',
    durationMin: 120,
    ecoMode: 'eco',
    timeMode: 'same',
    participants: [{ name: 'Іван', inputMode: 'meter', kwh: 0.6 }],
  };
  const res = calculateSession(config.tariff, session);
  const text = buildReportText(session, res);
  assert.ok(text.includes('2026-12-19'));
  assert.ok(text.includes('Іван'));
  assert.ok(text.includes('Разом:'));
  assert.ok(text.includes('Фонд ТО:'));
});

test('parseCSV handles BOM, quoted commas, and CRLF', () => {
  const sample = '\uFEFFДата,Нотатка,Сума\r\n"2026-12-19","Іван, Олена",180.5\r\n';
  const rows = parseCSV(sample);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], ['Дата', 'Нотатка', 'Сума']);
  assert.deepEqual(rows[1], ['2026-12-19', 'Іван, Олена', '180.5']);
});
