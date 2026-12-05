import fs from 'node:fs';
import path from 'node:path';

export function loadEnv(file = path.resolve('.env')) {
  if (!fs.existsSync(file)) return;
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const pos = line.indexOf('=');
    if (pos < 1) continue;
    const key = line.slice(0, pos).trim();
    const value = line.slice(pos + 1).trim().replace(/^['"]|['"]$/g, '');
    if (!(key in process.env)) process.env[key] = value;
  }
}

export const bool = (value, fallback = false) =>
  value == null ? fallback : ['1', 'true', 'yes', 'sim'].includes(String(value).toLowerCase());
