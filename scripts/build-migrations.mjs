import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export async function buildMigrationBundle(outputDirectory = path.join(root, 'dist', 'database')) {
  const migrationDirectory = path.join(root, 'database', 'migrations');
  const manifestPath = path.join(migrationDirectory, 'migration-order.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  if (manifest.formatVersion !== 1 || !Array.isArray(manifest.migrations) || !manifest.migrations.length) {
    throw new Error('INVALID_MIGRATION_MANIFEST');
  }

  const listed = new Set();
  for (let index = 0; index < manifest.migrations.length; index += 1) {
    const entry = manifest.migrations[index];
    if (entry.version !== index + 1) throw new Error('MIGRATION_VERSIONS_MUST_BE_CONTIGUOUS');
    if (typeof entry.file !== 'string' || !/^[0-9]{3}_[a-z0-9_]+\.sql$/.test(entry.file)) {
      throw new Error('INVALID_MIGRATION_FILENAME');
    }
    if (listed.has(entry.file)) throw new Error('DUPLICATE_MIGRATION_FILE');
    listed.add(entry.file);
  }

  const actual = (await readdir(migrationDirectory)).filter((name) => name.endsWith('.sql')).sort();
  const missing = [...listed].filter((name) => !actual.includes(name));
  const unlisted = actual.filter((name) => !listed.has(name));
  if (missing.length || unlisted.length) {
    throw new Error(JSON.stringify({ code: 'MIGRATION_MANIFEST_OUT_OF_SYNC', missing, unlisted }));
  }

  const sections = [];
  for (const entry of manifest.migrations) {
    const sql = await readFile(path.join(migrationDirectory, entry.file), 'utf8');
    sections.push([
      '-- ============================================================',
      '-- VERSION ' + String(entry.version).padStart(3, '0') + ' | SOURCE: database/migrations/' + entry.file,
      '-- Historical filename prefix is retained; manifest version controls execution order.',
      '-- ============================================================',
      sql.trim(),
      ''
    ].join('\n'));
  }

  await mkdir(outputDirectory, { recursive: true });
  const output = [
    '-- ExamGuard ordered deployment migration bundle.',
    '-- Apply database/schema.sql first, then this file exactly once to a NEW database.',
    '-- Existing installations must use a migration ledger and apply only unapplied versions.',
    '-- Canonical order: database/migrations/migration-order.json.',
    '',
    ...sections
  ].join('\n');
  const outputPath = path.join(outputDirectory, 'migrations_all.sql');
  await writeFile(outputPath, output, 'utf8');
  return { outputPath, migrationCount: manifest.migrations.length, lastVersion: manifest.migrations.length };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await buildMigrationBundle(process.argv[2] ? path.resolve(process.argv[2]) : undefined);
  console.log('Built ' + result.migrationCount + ' ordered migrations (through version ' + result.lastVersion + ') at ' + result.outputPath);
}
