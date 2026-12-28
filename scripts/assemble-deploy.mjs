import { cp, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { buildMigrationBundle } from './build-migrations.mjs';

const root = process.cwd();
const output = path.join(root, 'dist');
const apiBuild = path.join(root, 'apps', 'api', 'dist');
const webBuild = path.join(root, 'apps', 'web', 'dist');

await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });

// Keep the compiled Express application and its route modules at the output root.
await cp(apiBuild, output, { recursive: true });
// Serve the Vite frontend from the public directory beside server.js.
await cp(webBuild, path.join(output, 'public'), { recursive: true });

// Ship the non-secret Windows kiosk bootstrap files with the web application.
const kioskDownloads = path.join(output, 'public', 'downloads', 'examguard-kiosk');
await cp(path.join(root, 'windows-kiosk'), kioskDownloads, { recursive: true });
await import('./build-kiosk-installer.mjs');

// Ship the schema, canonical migration manifest, original SQL files, and a single
// deterministic SQL bundle in the Hostinger deployment artifact.
await cp(path.join(root, 'database'), path.join(output, 'database'), { recursive: true });
const migrationBundle = await buildMigrationBundle(path.join(output, 'database'));
console.log('Deployment migration bundle includes ' + migrationBundle.migrationCount + ' ordered migrations.');

console.log('Deployment bundle assembled at dist/ (API entry + public frontend + Windows kiosk setup + database migrations).');
