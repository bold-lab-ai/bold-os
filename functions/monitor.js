'use strict';
// The monitor: who consumed what on BOLD.OS (the things: monitor-things.js).
//
// consumption/{id} { thing, how: viewed | used, did, who (an email) or project, at | last, source? }: one for each
// person (or project) and thing, however often. Written by the pages (assets/js/monitor.js: their own, under
// '<uid>:…') and by the server: consumed() as something happens (an agent's call), sync() for what a document says
// (a project explores a problem, a comment). Nobody reads them but the server.
// consumed/{area}/things/{key} { thing, type, title, href, viewed, used, by: [{ name, did, at }], at }: what the site
// shows, to whoever sees that area; the projects among those who used it apart, in its by/projects, for whoever sees
// Projects. viewers: [{ name }], latest first (none for a type that's countOnly). Kept by onConsumption.
const crypto = require('crypto');
const T = require('./monitor-things');

const lower = (v) => String((v && typeof v === 'object' ? v.email : v) || '').trim().toLowerCase();
const sha = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 28);
const MAX_BY = 300;

// Pure: who made a thing: not among those who consumed it.
function makersOf(d){
  d = d || {};
  return [d.createdBy, d.by, d.submittedBy, d.addedBy, d.email, d.presenterEmail].concat(d.authorEmails || [], d.members || [], d.people || [], d.leads || [], d.speakers || [], d.contributors || [])
    .map(lower).filter((e) => e.indexOf('@') > 0);
}

// Pure: whether a thing's document is for everyone its area is for. One that's private, or an event that isn't out
// or is for a few, isn't monitored.
function isOpen(d){
  return !!d && d.hidden !== true && d.private !== true && ['exec', 'staff', 'none'].indexOf(d.visibleTo) < 0 && d.status !== 'draft';
}

// Pure: what a document at `path` says someone did with a thing, besides its interactions (below) → uses.
function usesOf(path, d){
  const seg = path.split('/'), out = [];
  if (!d) return out;
  if ((seg[0] === 'projects' && seg.length === 2) || (seg[0] === 'boards' && seg[2] === 'cards' && seg.length === 4)) {
    const project = d.projectId || seg[seg.length - 1], at = d.createdAt || 0;
    (Array.isArray(d.problems) ? d.problems : []).forEach((p) => out.push({ thing: 'problem:' + p, project, did: 'explores', at }));
    (Array.isArray(d.parents) ? d.parents : []).forEach((p) => out.push({ thing: 'project:' + p, project, did: 'part-of', at }));
  } else if (seg[0] === 'conversations' && seg[2] === 'messages' && seg.length === 4) {
    if (d.createdBy) out.push({ thing: 'conversation:' + seg[1], who: lower(d.createdBy), did: 'replied', at: d.at });
    const it = T.itemOfPost(seg[1]);   // an item's comments: the item's too
    if (it && d.createdBy) out.push({ thing: it, who: lower(d.createdBy), did: 'commented', at: d.at });
  } else if (seg[0] === 'branches' && seg.length === 2) {
    if (d.decidedBy && ['accepted', 'declined'].indexOf(d.status) >= 0) out.push({ thing: 'change:' + seg[1], who: lower(d.decidedBy), did: 'decided', at: d.decidedAt });
  }
  return out;
}
// Pure: an interaction (interactionsFor in index.js) → the use it is, or null.
const FROM_INTERACTION = ['reviewed', 'commented', 'replied', 'read', 'decided'];
function useOf(x){
  if (!x) return null;
  if (x.kind === 'presented' && /^project:/.test(x.thing || '')) return { thing: x.thing2, project: x.thing.slice(8), did: 'presented', at: x.at };
  if (FROM_INTERACTION.indexOf(x.kind) < 0 || !x.thing || !x.from) return null;
  return { thing: x.thing, who: x.from, did: x.kind, at: x.at };
}
const ms = (t) => typeof t === 'number' ? t : t && t.toMillis ? t.toMillis() : 0;
// Pure: uses → consumption documents by id, from `source` (a document's path).
function docsOf(uses, source){
  const out = {};
  uses.forEach(function(u){
    if (!T.valid(u.thing) || !(u.who || u.project)) return;
    if (u.project && u.thing === 'project:' + u.project) return;
    const rec = { thing: u.thing, how: 'used', did: u.did, at: ms(u.at), source };
    if (u.project) rec.project = String(u.project); else rec.who = u.who;
    out['s:' + sha([source, u.thing, u.did, u.who || u.project].join('|'))] = rec;
  });
  return out;
}

// Pure: a thing's consumption documents → its numbers, and who used it (each once, by the latest thing they did).
function tallyOf(recs, makers){
  const made = new Set(makers || []), viewed = {}, used = {};
  recs.forEach(function(r){
    const at = ms(r.last) || ms(r.at);
    if (r.who && made.has(r.who)) return;
    if (r.how === 'viewed') { if (r.who) viewed[r.who] = Math.max(viewed[r.who] || 0, at); return; }
    const k = r.project ? 'p:' + r.project : 'w:' + r.who;
    if (!used[k] || at > used[k].at) used[k] = { who: r.who || '', project: r.project || '', did: r.did || '', at };
  });
  const list = Object.keys(used).map((k) => used[k]).sort((a, b) => b.at - a.at);
  const viewers = Object.keys(viewed).sort((a, b) => viewed[b] - viewed[a]);
  return { viewed: viewers.length, viewers, used: list.length, people: list.filter((u) => u.who), projects: list.filter((u) => u.project) };
}

// Pure: an agent's call → the thing it consumed, or ''.
function agentThing(tool, args){
  const a = args || {}, s = (v) => String(v || '');
  if (tool === 'get_skill') return 'skill:' + s(a.name);
  if (tool === 'prompts/get') return 'skill:' + s(a.name);
  if (tool === 'get_project') return 'project:' + s(a.id);
  if (tool === 'read_page') return s(a.page) === 'boldiquette' ? 'handbook:boldiquette' : 'guide:' + s(a.page);
  if (tool === 'resources/read') {
    const m = /^bold:\/\/([a-z]+)(?:\/([^\/]+))?/.exec(s(a.uri));
    if (!m) return '';
    if (m[1] === 'boldiquette') return 'handbook:boldiquette';
    let id = ''; try { id = decodeURIComponent(m[2] || ''); } catch (e){ return ''; }
    return ['guide', 'skill', 'tool', 'event', 'project'].indexOf(m[1]) >= 0 && id ? m[1] + ':' + id : '';
  }
  return '';
}

module.exports = function({ db, logger, onDocumentWritten, personFor, SITE_URL }){
  const col = () => db.collection('consumption');
  const shown = (thing) => { const p = T.parse(thing); return db.collection('consumed').doc(T.TYPES[p.type].area).collection('things').doc(p.key); };

  // Something just consumed (an agent's call). Never throws.
  async function consumed(who, thing, did){
    who = lower(who);
    if (!who || !T.valid(thing)) return;
    try { await col().doc('e:' + sha([who, thing, did].join('|'))).set({ thing, how: 'used', did, who, last: Date.now() }); }
    catch (err){ logger.warn('Recording a use failed', { thing, error: String(err && err.message || err) }); }
  }

  // What a document says (usesOf, and its interactions), in place of what it said before.
  async function sync(path, d, interactions){
    const want = docsOf(usesOf(path, d).concat((interactions || []).map(useOf).filter(Boolean)), path), have = {};
    (await col().where('source', '==', path).get()).docs.forEach((s) => { have[s.id] = s.data(); });
    const b = db.batch(); let n = 0;
    Object.keys(have).forEach((id) => { if (!want[id]) { b.delete(col().doc(id)); n++; } });
    Object.keys(want).forEach((id) => { if (JSON.stringify(Object.entries(have[id] || {}).sort()) !== JSON.stringify(Object.entries(want[id]).sort())) { b.set(col().doc(id), want[id]); n++; } });
    if (n) await b.commit();
  }
  // Whether a document at `path` says anything (so others cost nothing).
  function isSource(path){
    const seg = path.split('/');
    return (seg.length === 2 && ['projects', 'branches'].indexOf(seg[0]) >= 0) ||
      (seg.length === 4 && ((seg[0] === 'boards' && seg[2] === 'cards') || (seg[0] === 'conversations' && seg[2] === 'messages')));
  }

  // A thing's document: { data, path } (data null: gone), or null for a type with none.
  async function docOf(p){
    const type = T.TYPES[p.type];
    if (p.type === 'paper') { const s = p.id.split('/'), r = db.doc('boards/' + s[0] + '/cards/' + s[1]); const x = await r.get(); return { data: x.exists ? x.data() : null }; }
    if (!type.docs) return null;
    for (const c of type.docs) {
      const x = await db.collection(c).doc(p.id).get();
      if (x.exists) return { data: x.data() };
    }
    return { data: null };
  }
  // A thing seen by whoever sees its area; a session or talk is as open as its event.
  async function open(p, doc){
    if (!doc) return true;
    if (!isOpen(doc.data)) return false;
    if ((p.type === 'session' || p.type === 'talk') && doc.data.eventSlug) {
      const ev = await db.collection('events').doc(doc.data.eventSlug).get();
      if (ev.exists && !isOpen(ev.data())) return false;
    }
    return true;
  }
  function titleOf(p, doc){
    const d = (doc && doc.data) || {};
    const own = p.type === 'page' ? pageTitle(p.id) : String(d.title || d.label || d.name || d.org || p.id);
    if (!p.part) return own;
    const part = (Array.isArray(d.parts) ? d.parts : []).filter((x) => x && x.id === p.part)[0];
    return own + ' › ' + (part && part.title ? part.title : /^c=/.test(p.part) ? 'a comment' : /^msg=/.test(p.part) ? 'a reply' : p.part.replace(/^[a-z]+=/, ''));
  }

  // Works out what the site shows of a thing, or takes it all away if it's gone or not open.
  async function tally(thing){
    const p = T.parse(thing);
    if (!p) return;
    const ref = shown(thing), type = T.TYPES[p.type], doc = await docOf(p);
    const recs = (await col().where('thing', '==', thing).get()).docs;
    if (!(await open(p, doc))) {
      for (let i = 0; i < recs.length; i += 400) { const b = db.batch(); recs.slice(i, i + 400).forEach((s) => b.delete(s.ref)); await b.commit(); }
      await ref.collection('by').doc('projects').delete(); await ref.delete();
      return;
    }
    const makers = makersOf(doc && doc.data);
    if (p.type === 'project') { const ws = await db.collection('projectWorkspaces').doc(p.id).get(); if (ws.exists) makers.push(...makersOf(ws.data())); }
    const t = tallyOf(recs.map((s) => s.data()), p.part ? [] : makers);
    const used = type.viewsOnly ? 0 : t.used;
    const out = { thing, type: p.type, title: titleOf(p, doc).slice(0, 200), href: type.href(p.id, doc && doc.data, p.part), viewed: t.viewed, used, by: [], at: Date.now() };
    if (used) out.by = await Promise.all(t.people.slice(0, MAX_BY).map(async (u) => ({ name: ((await personFor(u.who)) || {}).name || 'Someone', did: u.did, at: u.at })));
    if (!type.countOnly) out.viewers = await Promise.all(t.viewers.slice(0, MAX_BY).map(async (e) => ({ name: ((await personFor(e)) || {}).name || 'Someone' })));
    const by = ref.collection('by').doc('projects');
    if (!recs.length) { await by.delete(); return ref.delete(); }
    const projects = used ? (await Promise.all(t.projects.slice(0, MAX_BY).map(async (u) => {
      const d = await docOf({ type: 'project', id: u.project });
      return d.data ? { name: String(d.data.title || 'A project').slice(0, 200), href: T.TYPES.project.href(u.project, d.data), did: u.did, at: u.at } : null;
    }))).filter(Boolean) : [];
    await ref.set(out);
    if (projects.length) await by.set({ list: projects }); else await by.delete();
  }

  // Each consumption document: its thing worked out again, but not when someone only came back.
  const onConsumption = onDocumentWritten('consumption/{id}', async (event) => {
    const b = event.data.before.exists ? event.data.before.data() : null, a = event.data.after.exists ? event.data.after.data() : null;
    const things = new Set([b && b.thing, a && a.thing].filter(Boolean));
    if (a && b && a.how === 'viewed' && b.how === 'viewed' && a.thing === b.thing && a.who === b.who) return;
    if (a && !T.valid(a.thing)) return event.data.after.ref.delete();
    for (const t of things) {
      try { await tally(t); } catch (err){ logger.error('The monitor’s numbers failed', { thing: t, error: String(err && err.message || err) }); throw err; }
    }
  });

  // A thing's own document changed: gone or no longer open takes its numbers away; a new title shows.
  const TYPE_OF = {};
  Object.keys(T.TYPES).forEach((k) => (T.TYPES[k].docs || []).slice(0, 1).forEach((c) => { TYPE_OF[c] = k; }));
  async function docChanged(path, before, after){
    const seg = path.split('/'), type = seg.length === 2 && TYPE_OF[seg[0]];
    if (!type || !before) return;
    const name = (d) => String(d.title || d.label || d.name || d.org || '');
    if (after && isOpen(before) === isOpen(after) && name(before) === name(after)) return;
    const thing = type + ':' + seg[1];
    if (!T.valid(thing)) return;
    const things = [thing], area = T.TYPES[type].area;
    (await db.collection('consumed').doc(area).collection('things').where('thing', '>=', thing + '#').where('thing', '<', thing + '$').get()).docs.forEach((s) => things.push(s.data().thing));
    for (const t of things) if ((await shown(t).get()).exists) await tally(t);
  }

  // Every thing worked out again (Network › Rebuild).
  async function tallyAll(){
    const things = new Set((await col().select('thing').get()).docs.map((s) => s.data().thing));
    for (const t of things) try { await tally(t); } catch (err){ logger.error('The monitor’s numbers failed', { thing: t, error: String(err && err.message || err) }); }
  }

  // Someone deleting their profile (or a test account reset): what they consumed goes too.
  async function forget(email){
    const recs = (await col().where('who', '==', lower(email)).get()).docs;
    for (let i = 0; i < recs.length; i += 400) { const b = db.batch(); recs.slice(i, i + 400).forEach((s) => b.delete(s.ref)); await b.commit(); }
  }

  return { consumed, sync, isSource, docChanged, forget, tallyAll, onConsumption, agentUsed: (who, tool, args) => consumed(who, agentThing(tool, args), 'agent'),
    toolUsed: (who, name) => consumed(who, 'tool:' + name, 'agent') };
};

const PAGES = { 'index.html': 'Home', 'home-letter': 'The home letter', 'gpu-servers.html': 'GPU servers', 'audit-board.html': 'Internal review', 'people.html': 'Members', 'guides.html': 'How to',
  'tools.html': 'MCP server', 'diff.html': 'Differences from the BOLDiquette', 'problems.html': 'Problem Bank', 'benchmarks.html': 'Verifiers' };
// Pure: a page's name from its file.
function pageTitle(file){
  if (PAGES[file]) return PAGES[file];
  const t = file.replace(/\.html$/, '').replace(/-/g, ' ');
  return t.charAt(0).toUpperCase() + t.slice(1);
}
module.exports._internal = { usesOf, useOf, docsOf, tallyOf, agentThing, makersOf, isOpen, pageTitle };
