const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { parseHTML } = require('linkedom');

const read = file => fs.readFileSync(require.resolve('../src/' + file), 'utf8');

test('Research and Internal Review point to the submissions page with the same access', async () => {
  const site = (await import('../src/_data/site.js')).default;
  const links = site.nav.find(group => group.label === 'Research').links;
  assert.ok(links.some(x => x.href === 'submissions.html' && x.area === 'ml-cycle'));
  assert.match(read('pages/ml-cycle/submissions.html'), /^area: "ml-cycle"/m);
  assert.match(read('pages/ml-cycle/audit-board.html'), /href="submissions.html"/);
});

const venues = {
  iclr: { label: 'ICLR 2027', status: 'approved' },
  icml: { label: 'ICML 2026', status: 'approved' },
  proposed: { label: 'Proposed', status: 'pending' },
  retired: { label: 'Retired', status: 'approved', archived: true }
};
const papers = {
  iclr: {
    'a&b': { title: 'Learn <a> policy', authors: [{ name: 'Jo', email: 'hidden-address' }], status: 'abstract',
      abstractText: 'Rare rewards', overleafLink: 'https://www.overleaf.com/example#private', discussion: ['not for the list'] },
    old: { title: 'Previous work', authors: ['Ana'], abstract: 'Shared weights', status: 'submitted',
      registrationKind: 'past_paper', openProblemId: 'ak-123', submissionLink: 'https://openreview.net/forum?id=Example' }
  },
  icml: {
    old: { title: 'Same card id, different venue', status: 'conference', outcome: 'accepted',
      arxivLink: 'https://arxiv.org/abs/0000.12345', cameraReadyLink: 'https://example.org/print' }
  }
};

// Drive the actual page with a controllable Firestore observer for each venue.
function open(hash = '', allowed = true){
  const {document, window} = parseHTML('<html><body>' + read('pages/ml-cycle/submissions.html').split('---')[2] + '</body></html>');
  const find = id => document.getElementById(id);
  const esc = s => String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
  const watchers = new Map();
  const snap = (items, fromCache = false) => ({ metadata: {fromCache},
    docs: Object.entries(items).map(([id,x]) => ({id, data: () => x})) });
  function observe(key){
    return (options, send, error) => {
      watchers.set(key, {send, error});
      return () => watchers.delete(key);
    };
  }
  const db = {collection(name){
    assert.equal(name,'boards');
    return {
      where(...args){
        assert.deepEqual(args,['status','==','approved']);
        return {onSnapshot:observe('boards')};
      },
      doc(id){return {collection(child){
        assert.equal(child,'cards');
        return {onSnapshot:observe(id)};
      }};}
    };
  }};
  let auth, access;
  const user = {uid:'1',email:'test-account'};
  const BOLD = {
    getApp: () => ({}), getAuth: () => ({currentUser:user}),
    onUser(fn){ auth = fn; fn(user); },
    onFreshAccess(fn){fn({e:user.email});},
    onAccess(fn){ access = fn; fn({e:user.email}); },
    can: (area,what) => allowed && (what === 'view' && ['ml-cycle','problem-bank'].includes(area) || area === 'projects' && what === 'list'),
    escapeHtml:esc, copyBoxHtml: text => '<pre>' + esc(text) + '</pre>'
  };
  const location = new URL('https://example.org/preview/submissions.html' + hash);
  const context = vm.createContext({BOLD, document, window, URL, URLSearchParams, location,
    history:{ replaceState(state, name, href){location.href = new URL(href,location).href;} },
    firebase:{firestore:()=>db}});
  for (const file of ['audit-board/stages.js', 'pages/submissions.js']) vm.runInContext(read('assets/js/'+file), context);
  const send = (key, items, cached) => watchers.get(key).send(snap(items,cached));
  const search = value => {find('paperSearch').value = value; find('paperSearch').dispatchEvent(new window.Event('input'));};
  return { document, find, watchers, send, search, location, snap, rows:()=>document.querySelectorAll('#paperRows li'),
    signOut:()=>auth(null), revoke:()=>{allowed=false;access({e:user.email});} };
}

test('all approved venues are searchable, including drafts and past papers', () => {
  const p = open();
  p.send('boards', venues);
  assert.deepEqual([...p.watchers.keys()].sort(), ['boards','iclr','icml']);
  p.send('iclr', papers.iclr);
  p.send('icml', papers.icml);
  assert.equal(p.rows().length, 3);
  p.search('jo rewards');
  assert.equal(p.rows().length,1);
  const first = p.rows()[0];
  assert.match(first.textContent,/Learn <a> policy/);
  assert.match(first.textContent,/Overleaf/);
  assert.doesNotMatch(first.innerHTML,/hidden-address|not for the list/);
  assert.ok(first.querySelector('a[href="audit-board.html#board=iclr&card=a%26b"]'));
  assert.ok(first.querySelector('a[href="project.html#id=a%26b&board=iclr"]'));
  assert.doesNotMatch(p.find('paperLinks').textContent,/private|overleaf\.com/);
  assert.match(p.find('paperLinks').textContent,/\/preview\/audit-board.html#board=iclr&card=a%26b/);
  p.search('Ana shared');
  assert.equal(p.rows().length,1);
  assert.ok(p.rows()[0].querySelector('a[href="problem.html?problem=ak-123"]'));
  assert.ok(!p.rows()[0].querySelector('a[href^="project.html"]'));
  assert.match(p.rows()[0].textContent,/OpenReview/);
  p.search('icml');
  assert.equal(p.rows().length,1);
  assert.match(p.rows()[0].textContent,/Accepted/);
  assert.match(p.rows()[0].textContent,/arXiv/);
  assert.match(p.rows()[0].textContent,/Camera-ready/);
});

test('a venue link loads only that venue, and a link filter never infers a submission from a stage', () => {
  const p = open('#venue=iclr&source=submission');
  p.send('boards',venues);
  assert.ok(!p.watchers.has('icml'));
  p.send('iclr', {...papers.iclr, unsafe:{title:'Unsafe',status:'rebuttal',submissionLink:'javascript:alert(1)'}});
  assert.equal(p.rows().length,1);
  assert.match(p.rows()[0].textContent,/Previous work/);
  p.send('boards',{icml:venues.icml});
  assert.equal(p.rows().length,0);
  assert.ok(!p.watchers.has('iclr') && !p.watchers.has('icml'));
  assert.match(p.find('paperMessage').textContent,/unavailable/i);
});

test('untrusted links are not clickable and missing paper links stay visible', () => {
  const p = open('#venue=iclr');
  p.send('boards',venues);
  p.send('iclr', {bad:{title:'Look here', submissionLink:'javascript:alert(1)',overleafLink:'https://a:b@example.org/',
    arxivLink:'data:text/html,bad', cameraReadyLink:'https://notopenreview.net/forum?id=abc'}});
  assert.doesNotMatch(p.rows()[0].innerHTML,/javascript:|a:b@|data:text|>OpenReview</);
  p.send('iclr',{bad:{title:'Still here',submissionLink:'no URL'}});
  assert.equal(p.rows().length,1);
  assert.match(p.rows()[0].textContent,/No paper link/i);
});

test('access changes remove displayed data and ignore late results', () => {
  assert.equal(open('',false).watchers.size,0);
  for (const action of ['signOut','revoke']){
    const p = open('#venue=iclr');
    p.send('boards',venues);
    const late = p.watchers.get('iclr');
    p.send('iclr',papers.iclr,true);
    assert.equal(p.rows().length,0);
    p.send('iclr',papers.iclr);
    assert.equal(p.rows().length,2);
    p[action]();
    late.send(p.snap(papers.iclr));
    assert.equal(p.watchers.size,0);
    assert.equal(p.rows().length,0);
    assert.equal(p.find('paperLinks').textContent,'');
  }
});

test('a failed venue shows a warning, clears its rows and preserves the others', () => {
  const p = open();
  p.send('boards',venues);
  p.send('iclr',papers.iclr);
  p.send('icml',papers.icml);
  p.watchers.get('icml').error(new Error('read failed'));
  assert.equal(p.rows().length,2);
  assert.match(p.find('paperMessage').textContent,/ICML 2026/);
  p.watchers.get('boards').error(new Error('access changed'));
  assert.equal(p.rows().length,0);
  assert.equal(p.find('paperLinks').textContent,'');
});

test('reading a paper survives live updates and paging, with all matching cards in the copy box', () => {
  const p = open();
  p.send('boards',venues);
  p.send('iclr',papers.iclr);
  const abstract = () => p.document.querySelector('#paperRows details');
  abstract().setAttribute('open','');
  p.send('icml',Object.fromEntries(Array.from({length:21}, (_,i) => ['paper'+i, {title:'ICML paper '+i}])));
  assert.ok(abstract().hasAttribute('open'));
  assert.equal(p.rows().length,20);
  assert.equal(p.find('paperLinks').textContent.split('\n').length,23);
  p.find('paperMore').click();
  assert.equal(p.rows().length,23);
  assert.ok(abstract().hasAttribute('open'));
  const card = p.rows()[0].querySelector('.proj-title');
  assert.equal(card.getAttribute('target'),'_blank');
  assert.ok(card.getAttribute('rel').includes('noopener'));
  p.send('iclr', {old:papers.iclr.old});
  assert.equal(abstract().hasAttribute('open'),false);
});

test('changing venue drops the old subscription and clears stale matches', () => {
  const p = open();
  p.send('boards', venues);
  p.send('iclr',papers.iclr);
  p.send('icml',papers.icml);
  const late = p.watchers.get('iclr');
  const select = p.find('paperVenue');
  select.querySelector('[value="icml"]').selected = true;
  select.dispatchEvent(new p.document.defaultView.Event('change'));
  assert.equal(p.location.hash,'#venue=icml');
  assert.ok(!p.watchers.has('iclr'));
  late.send(p.snap(papers.iclr));
  assert.equal(p.rows().length,1);
  assert.match(p.rows()[0].textContent,/Same card id/);
  p.search('no matches expected');
  assert.ok(!p.find('paperLinks').textContent);
  assert.equal(p.find('paperCopy').hidden,true);
  p.revoke();
  assert.equal(p.find('paperSearch').value,'');
});
