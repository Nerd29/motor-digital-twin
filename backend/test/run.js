// Runs every *.test.js file in this folder, and fails loudly if there is none.
// (node --test with a pattern that matches nothing reports "tests 0" as a success.)
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const folder = fileURLToPath(new URL('.', import.meta.url));
const files = readdirSync(folder).filter((name) => name.endsWith('.test.js')).sort();
if (!files.length) {
  console.error(`No test files found in ${folder}`);
  process.exit(1);
}
console.log(`Running ${files.length} test files: ${files.join(', ')}`);
process.exit(spawnSync(process.execPath, ['--test', ...files], { cwd: folder, stdio: 'inherit' }).status ?? 1);