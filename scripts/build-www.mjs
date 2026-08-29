// Copy the web app into www/ — the folder Capacitor packages into the APK.
// There is no bundler: this is a plain copy of the files the browser loads.

import { cp, rm, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const OUT = join(ROOT, 'www');
const FILES = ['index.html', 'styles.css', 'manifest.webmanifest', 'sw.js'];
const DIRS = ['js', 'icons', 'vendor'];

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });
for (const f of FILES) await cp(join(ROOT, f), join(OUT, f));
for (const d of DIRS) await cp(join(ROOT, d), join(OUT, d), { recursive: true });
await writeFile(join(OUT, '.gitignore'), '*\n');   // generated output, never committed

console.log(`www/ built: ${FILES.length} files + ${DIRS.join(', ')}`);
