import { readFile, writeFile, copyFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

const root = process.cwd();
const sourceDir = path.join(root, 'windows-kiosk');
const outputDir = path.join(root, 'dist', 'public', 'downloads', 'examguard-kiosk');
const installerPath = path.join(sourceDir, 'Install-ExamGuard-Kiosk.ps1');
const agentPath = path.join(sourceDir, 'ExamGuard-Kiosk-Agent.ps1');

await mkdir(outputDir, { recursive: true });
const [installer, agent] = await Promise.all([
  readFile(installerPath, 'utf8'),
  readFile(agentPath, 'utf8')
]);
const placeholder = '__EXAMGUARD_EMBEDDED_AGENT_BASE64__';
if (!installer.includes(placeholder)) {
  throw new Error('Kiosk installer template is missing its embedded-agent placeholder.');
}
const embedded = Buffer.from(agent, 'utf8').toString('base64');
const standaloneInstaller = installer.replace(placeholder, embedded);
await writeFile(path.join(outputDir, 'Install-ExamGuard-Kiosk.ps1'), standaloneInstaller, 'utf8');
await Promise.all([
  copyFile(path.join(sourceDir, 'ExamGuard-Kiosk-Preflight.ps1'), path.join(outputDir, 'ExamGuard-Kiosk-Preflight.ps1')),
  copyFile(path.join(sourceDir, 'README.md'), path.join(outputDir, 'README.md')),
  copyFile(path.join(sourceDir, 'INSTALLATION-GUIDE.txt'), path.join(outputDir, 'INSTALLATION-GUIDE.txt')),
  copyFile(path.join(root, 'apps', 'web', 'public', 'logo .png'), path.join(outputDir, 'logo.png'))
]);
console.log('Generated the branded, self-contained ExamGuard Windows kiosk package.');
