import { readFileSync } from 'node:fs';

const files = ['config.json', 'history.json', 'manifest.webmanifest', 'package.json'];

for (const file of files) {
  const raw = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
  const parsed = JSON.parse(raw);

  if (file === 'config.json') {
    if (!parsed.version || typeof parsed.version !== 'string') {
      throw new Error('config.json: missing string "version"');
    }
    const t = parsed.tariff;
    if (!t || t.fuelPrice <= 0 || t.maintPerHour < 0 || t.idleLphEco <= 0 || t.idleLphNormal <= 0 || t.loadLpk <= 0) {
      throw new Error('config.json: invalid tariff numbers');
    }
    if (t.efficiency < 50 || t.efficiency > 100) {
      throw new Error('config.json: efficiency must be between 50 and 100');
    }
  }

  if (file === 'history.json' && !Array.isArray(parsed)) {
    throw new Error('history.json: must be a JSON array');
  }

  console.log(`OK: ${file}`);
}
