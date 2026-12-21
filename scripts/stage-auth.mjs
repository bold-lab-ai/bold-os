// Pages serves handler.html at /__/auth/handler, as it does on the organisation site.
// Copy only the helper. The organisation's index.html redirects to the old project URL.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import site from '../src/_data/site.js';

const [source, output] = process.argv.slice(2);
const init = JSON.parse(readFileSync(join(source, '__/firebase/init.json'), 'utf8'));
if (site.testMode || init.projectId !== site.firebase.projectId || init.appId !== site.firebase.appId ||
    init.apiKey !== site.firebase.apiKey) {
  throw new Error('The sign-in helper does not match the production Firebase app.');
}
const auth = join(output, '__/auth');
mkdirSync(auth, { recursive: true });
for (const file of ['handler.html', 'handler.js', 'iframe.html', 'iframe.js', 'experiments.js', 'links.html', 'links.js']) {
  copyFileSync(join(source, '__/auth', file), join(auth, file));
}
mkdirSync(join(output, '__/firebase'), { recursive: true });
init.authDomain = 'os.bold-lab.ai';
writeFileSync(join(output, '__/firebase/init.json'), JSON.stringify(init) + '\n');
