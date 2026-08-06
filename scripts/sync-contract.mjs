#!/usr/bin/env node
/**
 * Mirrors the realtime contract from the backend to the frontend.
 *
 * The contract (event names, payload shapes, domain projections) has to exist
 * on both sides of the wire, and the two must never drift — a renamed event
 * that only one side knows about is a bug that no compiler would otherwise
 * catch, because each project type-checks in isolation.
 *
 * Rather than a shared workspace package (which would couple the two build
 * pipelines and require a build step between them), the backend copy is
 * declared canonical and mirrored here:
 *
 *   node scripts/sync-contract.mjs           # copy backend -> frontend
 *   node scripts/sync-contract.mjs --check   # fail if they differ (CI)
 *
 * The generated files carry a header marking them read-only.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE_DIR = join(root, 'backend', 'src', 'shared', 'types');
const TARGET_DIR = join(root, 'frontend', 'src', 'types', 'contract');

const FILES = ['drawing.types.ts', 'room.types.ts', 'socket-events.ts', 'index.ts'];

const HEADER = `/**
 * AUTO-GENERATED — DO NOT EDIT.
 *
 * Mirrored from backend/src/shared/types by scripts/sync-contract.mjs.
 * Change the backend copy and re-run \`npm run sync:contract\` from the repo root.
 */

`;

const check = process.argv.includes('--check');
let drifted = 0;

if (!existsSync(TARGET_DIR)) mkdirSync(TARGET_DIR, { recursive: true });

for (const file of FILES) {
  const source = readFileSync(join(SOURCE_DIR, file), 'utf8');
  const expected = HEADER + source;
  const targetPath = join(TARGET_DIR, file);

  if (check) {
    const actual = existsSync(targetPath) ? readFileSync(targetPath, 'utf8') : '';
    if (actual !== expected) {
      console.error(`✗ ${file} is out of sync with the backend contract`);
      drifted += 1;
    }
    continue;
  }

  writeFileSync(targetPath, expected, 'utf8');
  console.log(`✓ synced ${file}`);
}

if (check) {
  if (drifted > 0) {
    console.error(`\n${drifted} contract file(s) drifted. Run: npm run sync:contract`);
    process.exit(1);
  }
  console.log('✓ frontend contract is in sync with the backend');
}
