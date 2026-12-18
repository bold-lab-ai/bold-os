'use strict';
// Sofya's prompts, as they are on the site (Agents › Prompts; prompt-list.js says what each is): skills/<key>, its `body`.
// Whatever asks Sofya for something reads its words here as it asks, so an accepted change is used within a minute.
// prompts/<key>.md is only what each starts as: a prompt that isn't on the site yet is put there from it, once (never over
// one that is), and it stands in, with an error logged, for one that can't be read or couldn't work (prompt-list.js
// issue: a PI can write to a skill without a branch), so Sofya is never left without one. Change a prompt on its page, not here.
const fs = require('fs');
const path = require('path');
const { LIST, of, issue } = require('./prompt-list');

const KEPT_MS = 60000;
const seeds = {};
// What it starts as, or '' (home-letter and talking-to-bold have only ever been on the site).
function seed(key){
  if (!(key in seeds)) {
    try { seeds[key] = fs.readFileSync(path.join(__dirname, 'prompts', key + '.md'), 'utf8').trim(); } catch (e) { seeds[key] = ''; }
  }
  return seeds[key];
}

module.exports = function({ db, logger, now = () => Date.now() }){
  const kept = {};
  let put = null;   // putting the missing ones there, once an instance
  function putMissing(){
    put = put || Promise.all(LIST.filter((p) => seed(p.key)).map((p) => db.collection('skills').doc(p.key).create({ name: p.key, title: p.title, description: p.what, body: seed(p.key), files: [],
      createdAt: now(), createdBy: '', updatedAt: now(), updatedBy: '', changeNote: 'As it was in the code' })
      .catch((err) => { if (err.code !== 6) logger.error('A prompt couldn’t be put on the site', { prompt: p.key, error: String(err.message) }); })));
    return put;
  }
  async function read(key){
    let body = '';
    try {
      const d = await db.collection('skills').doc(key).get();
      if (d.exists) body = String(d.data().body || '').trim();
      else if (seed(key)) await putMissing();
      if (!d.exists) return seed(key);
    } catch (err) { logger.error('A prompt couldn’t be read', { prompt: key, error: String(err.message) }); return seed(key); }
    const wrong = issue(key, body);
    if (wrong && seed(key)) { logger.error('A prompt on the site can’t work: what it started as is used', { prompt: key, wrong }); return seed(key); }
    return body;
  }
  // Its text now ('' only for one that has no beginning and isn't on the site).
  async function get(key){
    if (!of(key)) throw new Error('No such prompt: ' + key);
    const k = kept[key];
    if (k && now() - k.at < KEPT_MS) return k.text;
    const text = await read(key);
    if (text) kept[key] = { at: now(), text };
    return text;
  }
  return { get };
};
module.exports.seed = seed;
