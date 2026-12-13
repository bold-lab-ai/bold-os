'use strict';
// What an item of a collection is (functions/collections.js), on the server: `Item` is the base, with everything every
// collection's items do, and a subclass adds what only its own do, by overriding the methods below. A collection described
// by its `fields` alone needs none. The pages' side is BoldLists.extend (assets/js/lists/<key>.js).
//
// Nothing shared (list-items.js, comment-conversation.js, slack-thread.js, index.js) names a collection: it asks its kind.
// kinds({ access, series }).of(store) → that collection's, or null if it isn't one.

const lists = require('./collections');
const lower = (e) => String((e && typeof e === 'object' ? e.email : e) || '').trim().toLowerCase();
const isEmail = (e) => /^[^\s@]+@[^\s@]+$/.test(e);

class Item {
  // entry: { def, store } (collections.js `of`); ctx: what the subclasses need of the server.
  constructor(entry, ctx){ this.def = entry.def; this.store = entry.store; this.ctx = ctx || {}; }

  // ---------- what it's called, and where it is ----------
  title(x, id){ return String((x && x[this.store.name || 'title']) || (x && (x.title || x.name)) || id); }
  href(x, id){ return this.store.open + encodeURIComponent(id); }   // on the site
  // ---------- adding ----------
  // What's given ({ id?, after }), by whom → { id, value: its fields, made: what it starts with besides, next?: (n) → the
  // id to try if that one's taken }, or { error }.
  async checked(d){
    const r = lists.check(this.def, d.after), asked = this.def.ids ? String(d.id || '').trim() : '';
    if (r.error) return r;
    if (asked) return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(asked) && asked.length <= (this.def.ids.max || 60) ? { id: asked, value: r.value, made: {} } : { error: this.def.ids.label + ' is lowercase letters, digits and hyphens.' };
    const stem = lists.slugify(r.value[this.def.titled.key]);
    return stem ? { id: stem, value: r.value, made: {}, next: (n) => stem + '-' + n } : { error: 'Give it a ' + this.def.titled.label.toLowerCase() + ' with letters or numbers in it.' };
  }
  // ---------- changing ----------
  // What's given over item x, checked → { value: its fields, drop?: the ones it no longer has }, or { error }.
  async changing(x, after){ const r = lists.check(this.def, after); return r.error ? r : { value: this.keep(x, r.value) }; }
  // Of its fields, what isn't its form's to change stays.
  keep(x, value){ return value; }
  // What else follows, once it's changed, released or hidden (x: as it was).
  async changed(){}
  // Whether the changelog, which more people read, says what happens to it.
  open(){ return true; }
  // Told as it's added, besides the PIs and admins (who hear as its probation starts).
  async added(){}
  // ---------- removing ----------
  // Not kept when it's objected to: what only the one that was there had.
  get passing(){ return ['probation', 'order'].concat(this.files); }
  // What it has that isn't what people wrote: not kept in its history.
  get live(){ return ['probation', 'order']; }
  // What else is done to one, by whoever changes it: { name: (item, what's given, now) → the fields to set }.
  get acts(){ return {}; }
  // Its fields that are files (functions/item-files.js).
  get files(){ return (this.def.fields || []).filter((f) => f.type === 'file').map((f) => f.key); }
  // Takes it away → true, or false for the shared code to delete its document.
  async remove(){ return false; }
  // Its history, for whoever took it off, where its collection's own trigger writes its versions (index.js TRACKED).
  credit(){ return null; }
  // ---------- who ----------
  // Whose it is: they hear of its comments and of changes proposed to it.
  people(x){ return Array.from(new Set([lower(x && x.createdBy)])).filter(isEmail); }
  // Why this person can't add one, or change this one at once ('' if they can; `changes`: functions/collections.js). They have
  // the page's Edit already. full: a PI or admin.
  cannotAdd(email, full){
    if (this.def.changes === 'review') return 'A new ' + this.store.one + ' is proposed, on its page.';
    return this.def.changes === 'staff' && !full ? 'Only PIs and admins add to ' + this.def.title + '.' : '';
  }
  cannotChange(x, email, full){
    if (this.def.changes === 'review') return 'A change to it is proposed, on its page.';
    if (full || this.def.changes === 'edit') return '';
    if (this.def.changes === 'own') return lower(x && x.createdBy) === lower(email) ? '' : 'Only whoever added it, PIs and admins change it.';
    if (this.def.changes === 'staff') return 'Only PIs and admins change ' + this.def.title + '.';
    return lower(x && x.createdBy) === lower(email) ? '' : 'Only whoever added it, PIs and admins change it at once: propose a change instead.';
  }
  // Whether this person sees it. full: a PI or admin.
  async visible(email){ return this.ctx.access.can(email, this.def.area, 'view'); }
  // The lowest group that sees it, or 'none' while only its people do: its comments are in Conversations, so only if
  // everyone who sees those sees it too.
  async openTo(){ return this.ctx.access.levelOf(this.def.area, 'view'); }
}

// Something on a date, for a group: hidden until it's released, and seen by whom it's for.
class Gathering extends Item {
  href(x, id){ return /^[a-z0-9-]+\.html/.test((x && x.page) || '') ? x.page : super.href(x, id); }
  get acts(){ return { release: () => ({ hidden: false }), hide: () => ({ hidden: true }) }; }   // its days on probation start as it's written (series.js onOccurrenceWritten)
  open(x){ return x.hidden !== true && ['staff', 'exec'].indexOf(x.visibleTo) < 0; }
  newId(title){ return (lists.slugify(title) || 'event') + '-' + Math.random().toString(16).slice(2, 8); }
  async visible(email, x, full){
    if (full || this.people(x).indexOf(lower(email)) >= 0) return true;
    return x.hidden !== true && (await this.ctx.access.seesIt(email, x)) && super.visible(email);
  }
  async openTo(x){
    if (x.hidden) return 'none';
    const page = await super.openTo(x);
    if (page === 'everyone') return page;   // then everyone signed in sees every event (access.js eventGroup)
    const own = x.visibleTo === 'public' ? 'everyone' : x.visibleTo || 'internal', rank = require('./access').rank;
    return rank(own) > rank(page) ? own : page;
  }
}
class Event extends Gathering {
  async checked(d){ const r = lists.check(this.def, d.after); return r.error ? r : { id: this.newId(r.value.title), value: r.value, made: { hidden: true } }; }
  // An occurrence of a series: its organisers change it too, and who sees it is its series' to say.
  async cannotChange(x, email, full){
    const no = super.cannotChange(x, email, full);
    return no && x.series && (((await this.ctx.db.collection('eventSeries').doc(x.series).get()).data() || {}).organisers || []).map(lower).indexOf(lower(email)) >= 0 ? '' : no;
  }
  keep(x, value){ return x.series ? Object.assign(value, { visibleTo: x.visibleTo || 'internal' }) : value; }
  // Its programme isn't what its form asks: not its history's.
  get live(){ return super.live.concat(['days', 'venues']); }
}
class EventSeries extends Gathering {
  // Its organisers' to change, whoever added it.
  async cannotChange(x, email, full){ return full || ((x && x.organisers) || []).map(lower).indexOf(lower(email)) >= 0 ? '' : 'Only its organisers, PIs and admins change it.'; }
  async changing(x, after, email, full){ return this.ctx.series().changeSeries(x, after, full); }
  // Its Google Calendar event follows it.
  async changed(id, x){ await this.ctx.series().seriesChanged(id, x); }
  get acts(){
    const FieldValue = this.ctx.FieldValue, invited = (f) => (x, d, now, email) => x.kind === 'editions' ? { error: 'Only one with a Google Calendar invite is paused.' } : f(now, email);
    return Object.assign(super.acts, { pause: invited((now, email) => ({ pausedAt: now, pausedBy: email })), resume: invited(() => ({ pausedAt: FieldValue.delete(), pausedBy: FieldValue.delete() })) });
  }
  async checked(d, email){ const v = await this.ctx.series().newSeries(d.after, email); return { id: this.newId(v.title), value: v, made: { hidden: true, joined: [] } }; }
  async added(id, x, me){ await this.ctx.series().tellOrganisers(id, me.email, me.name || me.email.split('@')[0]); }
  people(x){ return Array.from(new Set(super.people(x).concat(((x && x.organisers) || []).map(lower)))).filter(isEmail); }
  // Its Google Calendar event is cancelled with it, and made again if it's added again.
  get passing(){ return super.passing.concat(['eventId', 'eventLink', 'meetUrl', 'guests', 'joined']); }
  // What Google Calendar said, and who's in it: not its history's.
  get live(){ return super.live.concat(['eventId', 'eventLink', 'meetUrl', 'eventMeeting', 'eventPausedAt', 'eventStart', 'guests', 'meetOpenCode', 'eventMoved', 'meetingMoved', 'joined', 'error', 'calendarLimitAt', 'nudgedFor', 'pausedAt', 'pausedBy']); }
  async remove(id){ await this.ctx.series().removeSeries(id); return true; }
}
class Guide extends Item {
  async checked(d, email){
    const r = lists.checkGuide(d.after), id = String(d.id || '');
    if (r.error) return r;
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id) || id.length > 60) return { error: 'Its name can only have lowercase letters, numbers and single hyphens.' };
    return { id, value: Object.assign(r.value, { parts: r.value.parts.map((p) => Object.assign(p, { changedBy: email })) }), made: {} };
  }
  credit(email, now, note){ return { updatedBy: email, updatedAt: now, changeNote: note }; }
}
class GpuServer extends Item {
  get passing(){ return super.passing.concat(['telemetry']); }
  // Its numbers come every minute from its reporter (gpu-servers.js): not its history's.
  get live(){ return super.live.concat(['telemetry']); }
  // Manual status: for one with no reporter. The next heartbeat replaces it.
  get acts(){ return { status: (x, d, now) => {
    const up = d.state !== 'error', n = Math.max(1, Math.round(Number(x.expectedGpus || 1))), busy = n - Math.min(n, Math.max(0, Math.round(Number(d.free) || 0)));
    const note = String(d.note || '').trim().slice(0, 300), mb = Math.round((Number(x.vramPerGpuGb) || 80) * 1024);
    return { telemetry: { reportedAt: now, source: 'manual', agentStatus: up ? 'ok' : 'error', error: up ? '' : note || 'Marked offline manually',
      gpus: up ? Array.from({ length: n }, (_, i) => ({ index: i, name: x.gpuModel || 'GPU', utilPct: i < busy ? 85 : 0, memUsedMb: i < busy ? Math.round(mb * 0.85) : 0, memTotalMb: mb, tempC: i < busy ? 65 : 32, processes: i < busy ? 1 : 0 })) : [] } };
  } }; }
}

// Kept by a server function of its own, which adds and changes it (benchmark-registry.js; index.js projectProposal…): here, only its
// comments, and who sees them.
class Kept extends Item {
  cannotAdd(){ return cap(lists.an(this.store.one)) + ' is added on its own page.'; }
  cannotChange(){ return 'It’s changed on its own page.'; }
}
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

const KINDS = { events: Event, eventSeries: EventSeries, guides: Guide, problemBank: Kept, projects: Kept, gpuServers: GpuServer };

function kinds(ctx, collections){
  const L = collections || lists, made = {};
  const of = (store) => {
    const e = L.of(String(store || ''));
    if (!e) return null;
    return made[e.store.store] || (made[e.store.store] = new (KINDS[e.store.store] || Item)(e, ctx));
  };
  return { of, aboutItem: (on) => aboutItem(on, L) };
}

// Pure: an item's comments (talk.js): 'item/<store>/<id>' → { store, id, post: the one conversation they are }, or null.
function aboutItem(on, L){
  const m = /^item\/([A-Za-z0-9_-]{1,60})\/([A-Za-z0-9_-]{1,80})$/.exec(String(on || ''));
  return m && (L || lists).of(m[1]) ? { store: m[1], id: m[2], post: 'cm-item-' + m[1] + '-' + m[2] } : null;
}
module.exports = Object.assign(kinds, { Item, KINDS, aboutItem });
