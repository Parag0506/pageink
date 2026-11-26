// Writes schema/brief.schema.json from src/brief-schema.ts, laid out by the repo's formatter.
// Run it after the contract types change.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { briefJsonText } from '../src/brief-schema';

const dir = resolve(import.meta.dirname, '../schema');
const file = resolve(dir, 'brief.schema.json');
mkdirSync(dir, { recursive: true });
writeFileSync(file, briefJsonText());
execFileSync('biome', ['format', '--write', file], { stdio: 'inherit' });
console.log('wrote schema/brief.schema.json');
