#!/usr/bin/env node
// Validate every committed benchmark result JSON under experiments/*/results.
// Used by CI and useful before committing result updates.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const experimentsDir = path.join(repoRoot, 'experiments');

const SKIP_DIRS = new Set(['node_modules', '.git', 'data', 'dist', 'build', 'out', 'target']);

function findResultFiles(dir) {
  const files = [];
  if (!fs.existsSync(dir)) return files;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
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
    if (Array.isArray(result.scenarios) && result.scenarios.length > 0) {
      for (const scenario of result.scenarios) {
        if (!scenario.id || !scenario.stats) {
          throw new Error(`scenario missing id/stats in ${rel}`);
        }
      }
      console.log(`OK  ${rel} (${result.scenarios.length} scenarios)`);
    } else if (Array.isArray(result.aggregate) && result.aggregate.length > 0 && Array.isArray(result.rows)) {
      for (const row of result.aggregate) {
        if (!row.id || !row.format) throw new Error(`aggregate row missing id/format in ${rel}`);
      }
      console.log(`OK  ${rel} (${result.aggregate.length} settings, ${result.rows.length} rows)`);
    } else {
      throw new Error('result must contain non-empty scenarios[] or aggregate[]+rows[]');
    }
  } catch (error) {
    failed += 1;
    console.error(`FAIL ${rel}: ${error.message}`);
  }
}

// Validate committed corpus manifests (existence + shape, not hashes of
// images, which are intentionally not stored in git).
const manifests = [];
function findManifests(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      findManifests(full);
    } else if (entry.name.endsWith('.json') && full.includes(`${path.sep}manifests${path.sep}`)) {
      manifests.push(full);
    }
  }
}
findManifests(path.join(repoRoot, 'experiments'));
for (const file of manifests) {
  const rel = path.relative(repoRoot, file);
  try {
    const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!manifest.schema?.startsWith('image-io-research/corpus-manifest/')) {
      throw new Error('bad corpus manifest schema');
    }
    if (!Array.isArray(manifest.files) || manifest.files.length === 0) {
      throw new Error('manifest files must be a non-empty array');
    }
    for (const f of manifest.files) {
      if (!f.name || !/^[a-f0-9]{64}$/.test(f.sha256) || !(f.width > 0) || !(f.height > 0)) {
        throw new Error(`invalid file entry in ${rel}: ${JSON.stringify(f).slice(0, 120)}`);
      }
    }
    console.log(`OK  ${rel} (${manifest.files.length} files)`);
  } catch (error) {
    failed += 1;
    console.error(`FAIL ${rel}: ${error.message}`);
  }
}

if (failed > 0) {
  console.error(`validate-results: ${failed} file(s) invalid`);
  process.exit(1);
}
console.log(`validate-results: all ${files.length} result file(s) and ${manifests.length} manifest(s) valid`);
