// Browsers may keep a file for ten minutes, so after an update a returning
// player could get new index.html with an old module, and the page would break.
// This gives every file an address that changes with its contents. All of them
// are listed in the import map in index.html, so the modules stay as they are.
//
// Run `npm run stamp` after changing any file. The tests fail if you forget.

import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url), text = (path) => readFileSync(new URL(path, root), 'utf8').replaceAll('\r\n', '\n');
const versioned = (path) => `${path}?v=${createHash('sha256').update(text(path)).digest('hex').slice(0, 8)}`;

/** index.html as it should be for the files on disk. */
export function stamped() {
  const modules = readdirSync(new URL('src/', root), { recursive: true }).map((f) => `src/${String(f).replaceAll('\\', '/')}`).filter((f) => f.endsWith('.js') && !f.includes('/vendor/')).sort();
  const map = JSON.stringify({ imports: Object.fromEntries(modules.map((f) => [`./${f}`, `./${versioned(f)}`])) }, null, 1);
  return text('index.html')
    .replace(/href="style\.css[^"]*"/, `href="${versioned('style.css')}"`)
    .replace(/<script type="importmap">[^]*?<\/script>/, () => `<script type="importmap">${map}</script>`)
    .replace(/src="src\/ui\.js[^"]*"/, `src="${versioned('src/ui.js')}"`);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) writeFileSync(new URL('index.html', root), stamped());
