import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const archive = path.join(repoRoot, 'template-source', 'purdue-v1.0.0.zip');
const output = path.join(repoRoot, 'apps', 'web', 'public', 'purdue-template');

if (!existsSync(archive)) {
  console.warn(
    'Purdue source ZIP is not present; skipping optional asset extraction. ' +
    'The ExamGuard homepage uses its bundled adaptation in apps/web/src/purdue-home.css.'
  );
  process.exit(0);
}

mkdirSync(path.dirname(output), { recursive: true });
rmSync(output, { recursive: true, force: true });
mkdirSync(output, { recursive: true });

const extraction = spawnSync('unzip', ['-oq', archive, 'assets/*', '-d', output], {
  cwd: repoRoot,
  encoding: 'utf8',
  stdio: 'inherit'
});

if (extraction.error) {
  throw new Error(`Could not start unzip to extract the original Purdue assets: ${extraction.error.message}`);
}
if (extraction.status !== 0) {
  throw new Error(`Purdue asset extraction failed (unzip exit code ${extraction.status}).`);
}

const required = [
  path.join(output, 'assets', 'css', 'style.css'),
  path.join(output, 'assets', 'bootstrap', 'css', 'bootstrap.min.css'),
  path.join(output, 'assets', 'webfonts', 'themify-icons.css')
];
for (const file of required) {
  if (!existsSync(file)) throw new Error(`Purdue archive extraction did not produce required file: ${file}`);
}

console.log('Extracted original Purdue v1.0.0 assets into apps/web/public/purdue-template/assets.');
