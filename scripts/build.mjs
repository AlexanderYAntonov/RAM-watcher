#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const metadata = JSON.parse(readFileSync(join(root, 'metadata.json'), 'utf8'));
const outDir = join(root, 'dist', metadata.uuid);

rmSync(outDir, { recursive: true, force: true });
mkdirSync(join(outDir, 'schemas'), { recursive: true });

cpSync(join(root, 'metadata.json'), join(outDir, 'metadata.json'));
cpSync(join(root, 'stylesheet.css'), join(outDir, 'stylesheet.css'));
cpSync(
  join(root, 'schemas', 'org.gnome.shell.extensions.ram-watcher.gschema.xml'),
  join(outDir, 'schemas', 'org.gnome.shell.extensions.ram-watcher.gschema.xml'),
);

await build({
  entryPoints: {
    extension: join(root, 'src', 'extension.ts'),
    prefs: join(root, 'src', 'prefs.ts'),
  },
  outdir: outDir,
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  target: 'es2022',
  external: ['gi://*', 'resource://*'],
  legalComments: 'none',
  logLevel: 'info',
});

execFileSync('glib-compile-schemas', [join(outDir, 'schemas')], { stdio: 'inherit' });

for (const file of ['extension.js', 'prefs.js', 'metadata.json', 'stylesheet.css']) {
  if (!existsSync(join(outDir, file)))
    throw new Error(`Сборка не создала ${file}`);
}

const size = (file) => `${(statSync(join(outDir, file)).size / 1024).toFixed(1)} КБ`;
console.log(`\nРасширение собрано: ${outDir}`);
console.log(`  extension.js — ${size('extension.js')}, prefs.js — ${size('prefs.js')}`);
