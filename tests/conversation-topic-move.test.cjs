const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { parseHTML } = require('linkedom');

const topics = [
  { id: 'advice', name: 'Advice', icon: '☎️' }, { id: 'research-brainstorms', name: 'Research', icon: '🧠' }
];
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
// The writes come from the page's own context: plain copies for comparison.
const plain = value => JSON.parse(JSON.stringify(value));

function openThread(uid, post, opts = {}) {
  const storage = new Map();
  const { document, window } = parseHTML('<html><body></body></html>');
  const snapshot = items => ({ docs: items.map(item => ({ id: item.id, data: () => item })) });
  const receivers = new Map(), docs = new Map(), written = [];
  const knownTopics = new Set(topics.map(t => t.id));
  function collection(name, parent) {
    const key = parent ? parent + '/' + name : name;
    const query = {
      doc: id => ({ __path: key + '/' + id, collection: child => collection(child, id),
        update: async d => { written.push(['update', key + '/' + id, d]); },
        onSnapshot: listener => { docs.set(key + '/' + id, listener); return () => docs.delete(key + '/' + id); } }),
      where: () => query,
      get: async () => snapshot(name === 'people' ? [{ id: 'URIVER', name: 'River Day', email: 'river@example.test' }] : []),
      onSnapshot: listener => { receivers.set(key, listener); return () => receivers.delete(key); },
    };
    return query;
  }
  let userChanged, accessChanged;
  const windowEvents = new Map();
  const context = {
    document, location: { hash: '#post=' + post.id }, URLSearchParams, CSS: { escape: String },
    Event: window.Event, setTimeout, requestAnimationFrame: fn => setTimeout(fn, 0), console,
    addEventListener: (event, listener) => windowEvents.set(event, listener),
    scrollTo: () => {}, scrollBy: () => {},
    getComputedStyle: () => ({ lineHeight: '20px' }),
    localStorage: { getItem: key => storage.get(key), setItem: (k, v) => storage.set(k, v), removeItem: k => storage.delete(k) },
    firebase: {
      firestore: () => ({ collection,
        runTransaction: async cb => cb({
          get: ref => Promise.resolve({ exists: knownTopics.has(String(ref.__path).split('/').pop()), data: () => ({}) }),
          set: (ref, d) => { written.push(['set', ref.__path, d]); },
          update: (ref, d) => { written.push(['update', ref.__path, d]); }
        }) }),
      auth: () => ({ currentUser: { uid, email: uid + '@example.test' } }),
      app: () => ({ functions: () => ({ httpsCallable: () => async () => ({ data: {} }) }) }),
    },
    BOLD: {
      getApp() {}, escapeHtml: String, filterButton: () => '<button type="button" class="bs-filterbtn"><span class="bs-filter-n" hidden></span></button>',
      can: () => true, cannotReason: () => '', isFullWrite: () => !!opts.full,
      moreMenuHtml: () => '', onUser: fn => { userChanged = fn; }, onAccess: fn => { accessChanged = fn; },
    },
    BoldEmoji: { names: async () => new Map([['tea', '🍵']]) },
    BoldMarkdown: { render: text => text },
  };
  context.history = { replaceState(_state, _title, hash) { context.location.hash = hash; } };
  context.window = context;
  window.HTMLElement.prototype.scrollIntoView = () => {};
  const dialogProto = Object.getPrototypeOf(document.createElement('dialog'));
  if (!dialogProto.showModal) dialogProto.showModal = function(){ this.open = true; };
  if (!dialogProto.close) dialogProto.close = function(){};
  vm.createContext(context);
  const page = fs.readFileSync(require.resolve('../src/pages/conversations.html'), 'utf8');
  const scripts = JSON.parse(page.match(/^scripts: (.*)$/m)[1]);
  for (const script of ['profile-photo.js', ...scripts.filter(name => name === 'search-rank.js' || name.startsWith('conversation'))]) {
    const asset = path.join(__dirname, '../src/assets/js', script);
    const file = fs.existsSync(asset) ? asset : path.join(__dirname, '../functions', script);
    vm.runInContext(fs.readFileSync(file, 'utf8'), context, { filename: script });
  }
  document.body.appendChild(context.BoldConversations.create({}).el);
  userChanged({ uid, displayName: uid });
  accessChanged({ e: uid + '@example.test' });
  receivers.get('conversationTopics')(snapshot(topics));
  receivers.get('conversations')(snapshot([post]));
  receivers.get(post.id + '/messages')(snapshot([]));
  // The topic picker's dialog (conversation-topic-picker.js prompt): open it, then its topics arrive.
  function dialog(){ return document.querySelector('dialog'); }
  return {
    document, written,
    button: () => document.querySelector('.bs-change-topic'),
    openDialog: async () => {
      document.querySelector('.bs-change-topic').click();
      receivers.get('conversationTopics')(snapshot(topics));
      await tick();
    },
    dialog,
    click: sel => dialog().querySelector(sel).click(),
    type: (sel, value) => { const el = dialog().querySelector(sel); el.value = value; el.dispatchEvent(new window.Event('input')); },
    publishTopics: items => receivers.get('conversationTopics')(snapshot(items)),
  };
}

const post = (extra) => Object.assign({ id: 'tea', title: 'When should we break?', name: 'Sam', body: 'Any ideas?', private: false, topicId: 'advice', createdBy: 'sam@example.test' }, extra);

test('only its starter, a PI or an admin, changes a conversation’s topic', async () => {
  const someoneElse = openThread('sam', post({ createdBy: 'river@example.test' }));
  assert.equal(someoneElse.button().disabled, true);
  assert.equal(someoneElse.button().getAttribute('title'), 'Only whoever started it, PIs and admins can change its topic');
  const aPi = openThread('sam', post({ createdBy: 'river@example.test' }), { full: true });
  assert.equal(aPi.button().disabled, false);
  const mine = openThread('sam', post());
  assert.equal(mine.button().disabled, false);
});

test('changing the topic moves the conversation to the chosen topic', async () => {
  const forum = openThread('sam', post());
  assert.match(forum.button().closest('.bs-topic-tools').querySelector('.bs-open-topic').textContent, /Advice/);
  await forum.openDialog();
  assert.equal(forum.dialog().querySelector('summary').textContent, '☎️ Advice');   // its topic starts chosen
  forum.click('[data-continue]');   // unchanged: nothing is written
  await tick();
  assert.equal(forum.written.length, 0);
  await forum.openDialog();
  forum.click('[data-topic=research-brainstorms]');
  forum.click('[data-continue]');
  await tick();
  assert.deepEqual(plain(forum.written), [['update', 'conversations/tea', { topicId: 'research-brainstorms' }]]);
});

test('changing the topic can create it in the same write', async () => {
  const forum = openThread('sam', post());
  await forum.openDialog();
  forum.click('.bs-topic-new');
  forum.type('.bs-topic-name', 'Tea time');
  forum.click('.bs-topic-save');
  await tick();
  assert.equal(forum.dialog().querySelector('summary').textContent, '🍵 Tea time');
  forum.click('[data-continue]');
  await tick();
  assert.deepEqual(plain(forum.written), [
    ['set', 'conversationTopics/tea-time', { name: 'Tea time', icon: '🍵' }],
    ['update', 'conversations/tea', { topicId: 'tea-time' }]
  ]);
});
