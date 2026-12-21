// The rotas' changes move out of the site's changelog into their own (rotaChangelog), where each is read by
// whoever sees its series (firestore.rules; functions/index.js rotaChangelog). Run once, after the functions,
// the rules and the pages that read rotaChangelog are live. Install functions/ dependencies first.
// node scripts/migrate-rota-changelog.cjs --project PROJECT_ID
// Inspect the dry run, then repeat with --apply. FIRESTORE_EMULATOR_HOST selects a local emulator.
// It can be run again: an entry already moved is left alone.
'use strict';
const { parseArgs } = require('node:util');
const Rotas = require('../functions/rota-kinds');
const { visibilityOf } = require('../functions/access');

// Pure: where an entry of the site's changelog goes. `slot`: its slot's data (null if deleted since);
// `seriesByPage`, `seriesById`: the rotas' series ({ id, hidden, visibleTo }).
// → { move: the entry with its series and audience } or { drop: why it isn't kept }.
function planEntry(entry, slot, seriesByPage, seriesById) {
  // Its slot's series; a slot deleted since, or from before slots named one: its rota's page's (none: the first rota's).
  const series = (slot && slot.seriesId && seriesById.get(slot.seriesId)) || seriesByPage.get(entry.page || Rotas.FIRST);
  if (!series) return { drop: 'no rota series for it' };
  if (series.hidden) return { drop: 'its series is hidden' };
  return { move: Object.assign({}, entry, { series: series.id, visibleTo: visibilityOf(series) }) };
}

async function migrate(db, apply, log) {
  const totals = {};
  const record = status => { totals[status] = (totals[status] || 0) + 1; };
  const [entries, seriesDocs] = await Promise.all([db.collection('changelog').where('collection', '==', 'groupRotaSlots').get(), db.collection('eventSeries').get()]);
  const all = seriesDocs.docs.map(d => Object.assign({}, d.data(), { id: d.id })).filter(s => Rotas.rotaOf(s.page));
  const seriesByPage = new Map(all.map(s => [s.page, s])), seriesById = new Map(all.map(s => [s.id, s]));
  for (const doc of entries.docs) {
    const entry = doc.data(), slot = entry.docId ? await db.collection('groupRotaSlots').doc(String(entry.docId)).get() : null;
    const plan = planEntry(entry, slot && slot.exists ? slot.data() : null, seriesByPage, seriesById);
    log(doc.id + ': ' + (plan.move ? 'move to rotaChangelog (' + plan.move.series + ', ' + plan.move.visibleTo + ')' : 'remove: ' + plan.drop));
    if (apply) {
      const batch = db.batch();
      if (plan.move) batch.set(db.collection('rotaChangelog').doc(doc.id), plan.move);
      batch.delete(doc.ref);
      await batch.commit();
    }
    record(plan.move ? 'moved' : 'removed');
  }
  return totals;
}

async function main() {
  const { values } = parseArgs({ options: { project: { type: 'string' }, apply: { type: 'boolean' } } });
  if (!values.project) throw new Error('Pass --project PROJECT_ID. The default is a dry run.');
  const admin = require('../functions/node_modules/firebase-admin');
  const app = admin.initializeApp({ projectId: values.project });
  try {
    console.log(values.apply ? 'Applying' : 'Dry run', values.project, process.env.FIRESTORE_EMULATOR_HOST || '(cloud)');
    console.log(await migrate(app.firestore(), values.apply, console.log));
  } finally { await app.delete(); }
}

if (require.main === module) main().catch(err => { console.error(err.message || err); process.exitCode = 1; });
module.exports = { planEntry, migrate };
