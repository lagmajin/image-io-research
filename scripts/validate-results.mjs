#!/usr/bin/env node
// Validate every committed benchmark result JSON under experiments/*/results.
// Used by CI and useful before committing result updates.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const experimentsDir = path.join(repoRoot, 'experiments');

function findResultFiles(dir) {
  const files = [];
  if (!fs.existsSync(dir)) return files;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...findResultFiles(full));
    } else if (
      entry.isFile() &&
      entry.name.endsWith('.json') &&
      full.includes(`${path.sep}results${path.sep}`)
    ) {
      files.push(full);
    }
  }
  return files;
}

const files = findResultFiles(experimentsDir);
if (files.length === 0) {
  console.error('validate-results: no result JSON files found under experiments/');
  process.exit(1);
}

let failed = 0;
for (const file of files) {
  const rel = path.relative(repoRoot, file);
  try {
    const result = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (typeof result.schema !== 'string' || !result.schema.startsWith('image-io-research/')) {
      throw new Error(`missing/invalid schema: ${result.schema}`);
    }
    if (!Array.isArray(result.scenarios) || result.scenarios.length === 0) {
      throw new Error('scenarios must be a non-empty array');
    }
    for (const scenario of result.scenarios) {
      if (!scenario.id || !scenario.stats) {
        throw new Error(`scenario missing id/stats in ${rel}`);
      }
    }
    console.log(`OK  ${rel} (${result.scenarios.length} scenarios)`);
  } catch (error) {
    failed += 1;
    console.error(`FAIL ${rel}: ${error.message}`);
  }
}

if (failed > 0) {
  console.error(`validate-results: ${failed} file(s) invalid`);
  process.exit(1);
}
console.log(`validate-results: all ${files.length} result file(s) valid`);
