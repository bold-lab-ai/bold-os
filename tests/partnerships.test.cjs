const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const access = require('../functions/access.js');

function loadModel(){
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'assets', 'js', 'partnerships-model.js'), 'utf8');
  const ctx = { window: {} };
  vm.runInNewContext(src, ctx);
  return ctx.window.BoldPartnerships;
}

const M = loadModel();
const plain = (v) => JSON.parse(JSON.stringify(v));

test('partnerships access defaults: everyone views, edited via GitHub PRs only', () => {
  assert.ok(access.PAGES.some(([k, label]) => k === 'partnerships' && label === 'Partnerships'));
  assert.deepStrictEqual(access.DEFAULT_PAGES.partnerships, { view: 'everyone', edit: 'none' });
  const parsed = access.parseAccessTable('| Page | Edit |\n|---|---|\n| Calendar | Everyone |\n| Your profile | Everyone |');
  assert.deepStrictEqual(parsed.partnerships, { view: 'everyone', edit: 'none' });
});

test('src/_data/partnerships.json entries are valid, uniquely keyed, and contain no emails', () => {
  const data = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', '_data', 'partnerships.json'), 'utf8'));
  assert.ok(Array.isArray(data) && data.length > 0, 'partnerships.json must be a non-empty array');
  const seen = new Set();
  for (const entry of data) {
    assert.match(String(entry.id || ''), /^[a-z0-9-]+$/, 'each entry needs a lowercase slug id');
    assert.ok(!seen.has(entry.id), 'duplicate id: ' + entry.id);
    seen.add(entry.id);
    const res = M.validatePartnership(entry);
    assert.strictEqual(res.ok, true, entry.id + ': ' + (res.error || 'invalid'));
    assert.doesNotMatch(JSON.stringify(entry), /@[\w.-]+\.[a-z]{2,}/i, 'no personal emails in public partnerships.json: ' + entry.id);
  }
});

test('validatePartnership accepts valid entries and normalises fields', () => {
  const res = M.validatePartnership({
    name: '  Aurora Compute ',
    status: 'ACTIVE',
    contributionType: 'Compute',
    contribution: '  100,000 H100 GPU hours  ',
    owner: 'Pat PI',
    contact: 'Alex Partner',
    url: 'https://example.com/aurora',
    since: '2026-06',
    notes: 'Quarterly check-ins.',
  });
  assert.strictEqual(res.ok, true);
  assert.deepStrictEqual(plain(res.data), {
    name: 'Aurora Compute',
    status: 'active',
    contributionType: 'compute',
    contribution: '100,000 H100 GPU hours',
    owner: 'Pat PI',
    contact: 'Alex Partner',
    url: 'https://example.com/aurora',
    since: '2026-06',
    notes: 'Quarterly check-ins.',
  });
});

test('validatePartnership rejects missing required fields, bad status, bad URL or bad date', () => {
  assert.strictEqual(M.validatePartnership({ status: 'active', contribution: 'GPU hours' }).ok, false);
  assert.strictEqual(M.validatePartnership({ name: 'Acme', status: 'paused', contribution: 'GPU hours' }).ok, false);
  assert.strictEqual(M.validatePartnership({ name: 'Acme', status: 'active', contribution: '' }).ok, false);
  assert.strictEqual(M.validatePartnership({ name: 'Acme', status: 'active', contribution: 'Credits', url: 'http://insecure.example' }).ok, false);
  assert.strictEqual(M.validatePartnership({ name: 'Acme', status: 'active', contribution: 'Credits', since: 'June 2026' }).ok, false);
  assert.strictEqual(M.validatePartnership({ name: 'Acme', status: 'discussion', contribution: 'Credits', since: '2026' }).ok, true);
  assert.strictEqual(M.validatePartnership({ name: 'Acme', status: 'inactive', contribution: 'Credits', since: '2026-03-15' }).ok, true);
});

test('sortPartnerships orders by traffic light (active -> discussion -> inactive), then name', () => {
  const sorted = M.sortPartnerships([
    { name: 'Zeta', status: 'active' },
    { name: 'Alpha', status: 'inactive' },
    { name: 'Beta', status: 'discussion' },
    { name: 'Acme', status: 'active' },
    { name: 'Gamma', status: 'discussion' },
  ]);
  assert.deepStrictEqual(plain(sorted.map((x) => x.name)), ['Acme', 'Zeta', 'Beta', 'Gamma', 'Alpha']);
});

test('summarizePartnerships counts each traffic-light bucket and contribution type', () => {
  const sum = M.summarizePartnerships([
    { status: 'active', contributionType: 'compute' },
    { status: 'active', contributionType: 'funding' },
    { status: 'discussion', contributionType: 'compute' },
    { status: 'inactive', contributionType: '' },
  ]);
  assert.deepStrictEqual(plain(sum), {
    total: 4,
    active: 2,
    discussion: 1,
    inactive: 1,
    byType: { compute: 2, funding: 1 },
  });
});

test('filterPartnerships filters by status tab, contribution type, and multi-word query', () => {
  const list = [
    { name: 'Aurora Compute', status: 'active', contributionType: 'compute', contribution: '120k H100 hours', owner: 'Pat PI', notes: '' },
    { name: 'Northstar', status: 'discussion', contributionType: 'funding', contribution: 'PhD fellowships', owner: 'Ines', notes: 'ICML travel' },
    { name: 'Meridian', status: 'inactive', contributionType: 'data', contribution: 'Robotics dataset', owner: 'Pat PI', notes: '' },
  ];
  assert.deepStrictEqual(plain(M.filterPartnerships(list, { tab: 'active' }).map((x) => x.name)), ['Aurora Compute']);
  assert.deepStrictEqual(plain(M.filterPartnerships(list, { tab: 'all', type: 'funding' }).map((x) => x.name)), ['Northstar']);
  assert.deepStrictEqual(plain(M.filterPartnerships(list, { tab: 'all', query: 'pat h100' }).map((x) => x.name)), ['Aurora Compute']);
  assert.deepStrictEqual(plain(M.filterPartnerships(list, { tab: 'discussion', query: 'icml' }).map((x) => x.name)), ['Northstar']);
  assert.deepStrictEqual(plain(M.filterPartnerships(list, { tab: 'inactive', query: 'icml' })), []);
});

test('newTagsInText returns only newly added Slack tags', () => {
  const before = 'Check with @[Pat PI](UTESTPI) next week.';
  const after = 'Check with @[Pat PI](UTESTPI) and @[Ines Internal](UTESTIN) about renewal.';
  assert.deepStrictEqual(plain(M.newTagsInText(before, after)), [{ id: 'UTESTIN', name: 'Ines Internal' }]);
  assert.deepStrictEqual(plain(M.newTagsInText(after, after)), []);
});
