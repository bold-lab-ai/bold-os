'use strict';
// node describe.cjs <functions dir> <out.json>: what each function is. It runs the functions' code, so in a
// pull request's preview only the job with no credentials does this.
const path = require('node:path'), fs = require('node:fs');
function describe(code){
  return Object.entries(code).map(([name, f]) => {
    const e = f && f.__endpoint;
    if (!e) return null;
    const num = (v) => (typeof v === 'number' ? v : null);
    const d = { name, kind: 'other', timeout: num(e.timeoutSeconds), memory: num(e.availableMemoryMb) };
    if (e.callableTrigger) d.kind = 'callable';
    else if (e.eventTrigger) {
      const t = e.eventTrigger;
      Object.assign(d, { kind: 'trigger', event: t.eventType, document: (t.eventFilterPathPatterns || {}).document || (t.eventFilters || {}).document });
    }
    return d;
  }).filter(Boolean);
}
module.exports = { describe };
if (require.main === module) {
  process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-bold-os';
  process.env.FIREBASE_CONFIG = process.env.FIREBASE_CONFIG || JSON.stringify({ projectId: process.env.GCLOUD_PROJECT });
  const out = describe(require(path.resolve(process.argv[2], 'index.js')));
  fs.writeFileSync(process.argv[3], JSON.stringify(out));
  process.exit(0);
}
