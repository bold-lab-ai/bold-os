// What's new in BOLD.OS itself, for the home letter (functions/home-letter.js newsOf): the site's code changes, as the
// site lists them when it's built (whats-new.json: src/pages/whats-new.njk, src/_data/commits.js), so a feature is news once it's on the site.
'use strict';

const KEPT = 10 * 60000, WAIT = 5000, MAX_AREA = 8, MAX = 14000;
// What nobody on the site would notice.
const INSIDE = /^(merge\b|tests?\b|previews?\b|docs?\b|github\b|chore|ci\b|refactor|revert\b)/i;

// Pure: the changes since `since` as the letter reads them, by the part of BOLD.OS they're to ("Project page: …"), the
// part with the latest first → [{ where, changes: [what, newest first], more }]; where '' for one that names no part.
// What was taken back since is left out with what took it back. At most MAX_AREA a part, and MAX characters in all.
function features(rows, since){
  const undone = new Set(), areas = new Map();
  (rows || []).filter((r) => r && r.at > since && typeof r.subject === 'string').sort((a, b) => b.at - a.at).forEach((r) => {
    const back = /^Revert "(.*)"$/.exec(r.subject);
    if (back) { undone.add(back[1]); return; }
    if (undone.delete(r.subject) || INSIDE.test(r.subject)) return;
    const m = /^([^:]{2,40}): (.+)$/.exec(r.subject), where = m ? m[1] : '', what = m ? m[2] : r.subject;
    if (!areas.has(where)) areas.set(where, []);
    areas.get(where).push(what);
  });
  const out = [];
  let size = 0;
  areas.forEach((all, where) => {
    const changes = all.slice(0, where ? MAX_AREA : all.length), row = { where, changes, more: all.length - changes.length || undefined };
    while (changes.length && size + JSON.stringify(row).length > MAX) { changes.pop(); row.more = all.length - changes.length; }
    if (changes.length) { size += JSON.stringify(row).length; out.push(row); }
  });
  return out;
}

// The site's { pages: [[title, page, area]], changes: [{ at, subject }] }, kept 10 minutes; both empty when the site
// can't be reached (the letter is written without them).
function reader({ SITE_URL, logger, fetchImpl }){
  let hit = null;
  return async function(){
    if (hit && Date.now() - hit.at < KEPT) return hit.value;
    try {
      const r = await (fetchImpl || fetch)(SITE_URL + 'whats-new.json', { signal: AbortSignal.timeout(WAIT) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const value = await r.json();
      if (!Array.isArray(value.changes) || !Array.isArray(value.pages)) throw new Error('not what it should hold');
      hit = { at: Date.now(), value };
      return value;
    } catch (err){ logger.warn('whats-new: the site’s changes couldn’t be read', { error: String((err && err.message) || err) }); return hit ? hit.value : { pages: [], changes: [] }; }
  };
}

module.exports = { features, reader };
