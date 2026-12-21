// Demo data for the local test copy (scripts/test-site.sh): the Firestore emulator of the demo
// project `demo-bold-os` only (it refuses anything else). Test accounts (test-mode.js's), their
// groups and details, the BOLDiquette's Who is BOLD, Get started, the access table, event series
// (two required for BOLD-internal), the reading group's rota (its pool, past and coming sessions) and two
// projects. All made up.
// BOLDIQUETTE_PARTS=<a JSON file of the BOLDiquette's parts> uses those instead of a stand-in
// (the real ones are BOLD-internal: keep that file outside the repo).
'use strict';
const path = require('path');
const fs = require('fs');
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
const admin = require(path.join(__dirname, '../functions/node_modules/firebase-admin'));
if (process.env.GCLOUD_PROJECT && process.env.GCLOUD_PROJECT !== 'demo-bold-os') throw new Error('Only the demo project.');
admin.initializeApp({ projectId: 'demo-bold-os' });
const db = admin.firestore();

const people = [
  ['UTESTPI', 'Pat PI', 'pi@example.com', 'exec', 'PI'],
  ['UTESTIN', 'Ines Internal', 'internal@example.com', 'internal', 'PhD student'],
  ['UTESTAS', 'Ari Associate', 'associate@example.com', 'associate', 'Collaborator'],
  ['UTESTPA', 'Pan Person', 'pan@example.com', null, 'Visitor'],
  ['UTESTNW', 'Nell New', 'new@example.com', undefined, ''],
];
const STAND_IN_WHO = [
  'Any member of BOLD is a **BOLDie**.',
  '', '#### BOLD-exec', '- **Who**: the PIs', '- **Requirements**:', '  - Shape BOLD',
  '', '#### BOLD-internal', '- **Who**: PhD students and staff', '- **Privilege**:', '  - Access to the PIs for supervision',
  '- **Requirements**:', '  - Takes an active part in shaping and running BOLD', '  - Presents in the group meeting when it’s their turn',
  '', '#### BOLD-associate', '- **Who**: collaborators', '- **Requirements**:', '  - Contribute to research, operations, or funding',
  '', '#### PAN-BOLD', '- All members of the BOLD Slack', '- **Requirements**:', '  - Follow the Collaboration Etiquette',
].join('\n');
const LEVEL = (v, e) => ({ view: v, edit: e });
// Sam's link to the changes Pat proposed (joinChanges' key; hex, as join.html reads it).
const DEMO_JOIN_KEY = 'dec0de0c0ffee';

(async () => {
  const b = db.batch();
  const set = (p, d) => b.set(db.doc(p), d);
  set('roles/pis', { emails: ['pi@example.com'] });
  set('roles/admins', { emails: [] });
  // The Service desk's cards (service-desk.html), as on BOLD.OS; the template's file is uploaded on the page.
  [['get-started', 'Get started at BOLD', 'Getting set up at BOLD, and settling in Oxford and London.', 'get-started.html'],
   ['letters', 'Recommendation letters', 'Ask anyone in BOLD to be your referee. They get a Slack message, and you see when each letter is in.', 'letters.html'],
   ['introductions', 'Introductions', 'Offer to introduce people to someone at a company or institution you know, and ask for an introduction on what others offer.', 'introductions.html'],
   ['preprint-template', 'Preprint template', 'The lab’s LaTeX template for preprints.', '']]
    .forEach(([id, title, text, href], i) => set('serviceDesk/' + id, { title, text, href, order: i + 1, updatedBy: 'pi@example.com', updatedAt: Date.now() }));
  // As on BOLD.OS since 2026-11-06 (the BOLDiquette's Who can do what): everyone signed in sees everything.
  set('settings/access', { pages: {
    boldiquette: LEVEL('everyone', 'internal'), profile: LEVEL('everyone', 'everyone'), 'get-started': LEVEL('everyone', 'associate'),
    projects: LEVEL('everyone', 'everyone'), 'problem-bank': LEVEL('everyone', 'everyone'), events: LEVEL('everyone', 'internal'), calendar: LEVEL('everyone', 'associate'),
    people: LEVEL('everyone', 'internal'), requests: LEVEL('everyone', 'internal'), 'service-desk': LEVEL('everyone', 'associate'),
    guides: LEVEL('everyone', 'internal'), agents: LEVEL('everyone', 'internal'), tools: LEVEL('everyone', 'internal'), skills: LEVEL('everyone', 'internal'),
    'ml-cycle': LEVEL('everyone', 'internal'), search: LEVEL('everyone', 'internal'), changelog: LEVEL('everyone', 'internal'),
    experimental: LEVEL('everyone', 'associate'), conversations: LEVEL('everyone', 'associate'),
    'gpu-servers': LEVEL('everyone', 'exec'),
    partnerships: LEVEL('everyone', 'internal'),
  } });
  // Demo partnerships (partnerships.html), one for each kind of acknowledgment.
  const PARTNER = (o) => Object.assign({ status: 'active', contributionType: 'funding', owner: '', contact: '', url: '', since: '2026', notes: '', ack: null, createdAt: 1, updatedBy: 'pi@example.com', updatedAt: 1 }, o);
  set('partnerships/demo-council', PARTNER({ name: 'Demo Research Council', contribution: 'The lab’s core grant.', ack: { scope: 'lab', grantId: 'DEMO1234', template: 'This work was supported by the Demo Research Council [grant number DEMO1234].' } }));
  set('partnerships/demo-cluster', PARTNER({ name: 'Demo Cluster', contributionType: 'compute', contribution: 'GPU hours.', ack: { scope: 'project', grantId: '', template: 'We used the Demo Cluster.', latex: 'We used the Demo Cluster~\\cite{demo}.', bibtex: '@misc{demo, title={Demo Cluster}}' } }));
  set('partnerships/demo-fellowship', PARTNER({ name: 'Demo Fellowship', contribution: 'A personal fellowship.', ack: { scope: 'person', grantId: 'DF/1', template: '{names} {acknowledges} funding from a Demo Fellowship (grant DF/1).' } }));
  set('partnerships/demo-institute', PARTNER({ name: 'Demo Institute', status: 'discussion', contributionType: 'research', contribution: 'A joint project.' }));
  // Demo clusters (clusters.html): one we run, with the servers below, and one we don't.
  const CLUSTER = (o) => Object.assign({ description: '', provider: '', gpus: '', contact: '', access: '', rules: '', docs: '', createdAt: 1, createdBy: 'pi@example.com', updatedAt: 1, updatedBy: 'pi@example.com' }, o);
  set('list_clusters/demo-cluster', CLUSTER({ id: 'demo-cluster', title: 'Demo cluster', description: 'Our own machines.', managed: 'us', contact: 'Pat PI', access: 'Ask for an account.', rules: 'Leave room for others.' }));
  set('list_clusters/demo-national', CLUSTER({ id: 'demo-national', title: 'Demo national facility', description: 'A shared national cluster.', managed: 'partner', provider: 'Demo University', gpus: '10 nodes of 4 GPUs', docs: 'https://example.com/docs' }));
  // Demo GPU servers (gpu-servers.html): available, overloaded, offline (stale), and GPU fault.
  const nowMs = Date.now();
  const makeGpus = (n, model, vramMb, specs) => Array.from({ length: n }, (_, i) => Object.assign(
    { index: i, name: model, utilPct: 0, memUsedMb: 512, memTotalMb: vramMb, tempC: 34, powerW: 65, powerLimitW: 700, processes: 0 },
    specs[i] || {}
  ));
  set('gpuServers/bold-h100-01', {
    name: 'BOLD H100 Node 01', hostname: 'h100-01.bold.internal', location: 'London', cluster: 'demo-cluster',
    gpuModel: 'NVIDIA H100 80GB', expectedGpus: 8, vramPerGpuGb: 80, staleMinutes: 10, overloadPct: 90,
    maintenance: false, maintenanceNote: '', notes: 'Primary training node. Slurm partition `h100`.',
    telemetry: {
      reportedAt: nowMs - 25000, source: 'agent', agentStatus: 'ok', error: '',
      gpus: makeGpus(8, 'NVIDIA H100 80GB', 81920, {
        0: { utilPct: 84, memUsedMb: 64000, tempC: 67, powerW: 510, processes: 1 },
        1: { utilPct: 79, memUsedMb: 61440, tempC: 65, powerW: 480, processes: 1 },
        2: { utilPct: 42, memUsedMb: 32768, tempC: 54, powerW: 310, processes: 1 },
      }),
      host: { cpuLoad1: 12.4, cpuLoad5: 11.8, cpuCores: 128, memUsedGb: 310, memTotalGb: 1024, diskUsedPct: 48, uptimeSec: 86400 * 19 },
    },
    createdAt: nowMs, updatedAt: nowMs, updatedBy: 'pi@example.com',
  });
  set('gpuServers/bold-h100-02', {
    name: 'BOLD H100 Node 02', hostname: 'h100-02.bold.internal', location: 'London', cluster: 'demo-cluster',
    gpuModel: 'NVIDIA H100 80GB', expectedGpus: 8, vramPerGpuGb: 80, staleMinutes: 10, overloadPct: 90,
    maintenance: false, maintenanceNote: '', notes: 'Dedicated to large-scale pretraining runs.',
    telemetry: {
      reportedAt: nowMs - 40000, source: 'agent', agentStatus: 'ok', error: '',
      gpus: makeGpus(8, 'NVIDIA H100 80GB', 81920, Object.fromEntries(Array.from({ length: 8 }, (_, i) => [i, { utilPct: 97, memUsedMb: 77824, tempC: 78, powerW: 660, processes: 2 }]))),
      host: { cpuLoad1: 96.2, cpuLoad5: 88.5, cpuCores: 128, memUsedGb: 820, memTotalGb: 1024, diskUsedPct: 71, uptimeSec: 86400 * 11 },
    },
    createdAt: nowMs, updatedAt: nowMs, updatedBy: 'pi@example.com',
  });
  set('gpuServers/bold-a100-01', {
    name: 'BOLD A100 Node 01', hostname: 'a100-01.bold.internal', location: 'London', cluster: 'demo-cluster',
    gpuModel: 'NVIDIA A100 80GB', expectedGpus: 4, vramPerGpuGb: 80, staleMinutes: 10, overloadPct: 90,
    maintenance: false, maintenanceNote: '', notes: 'Check IPMI if heartbeat stops for more than 10 minutes.',
    telemetry: {
      reportedAt: nowMs - 34 * 60000, source: 'agent', agentStatus: 'ok', error: '',
      gpus: makeGpus(4, 'NVIDIA A100 80GB', 81920, {}),
      host: { cpuLoad1: 2.1, cpuLoad5: 2.0, cpuCores: 64, memUsedGb: 90, memTotalGb: 512, diskUsedPct: 35, uptimeSec: 86400 * 4 },
    },
    createdAt: nowMs, updatedAt: nowMs, updatedBy: 'pi@example.com',
  });
  set('gpuServers/bold-l40s-01', {
    name: 'BOLD L40S Eval Node', hostname: 'l40s-01.bold.internal', location: 'London', cluster: 'demo-cluster',
    gpuModel: 'NVIDIA L40S 48GB', expectedGpus: 4, vramPerGpuGb: 48, staleMinutes: 10, overloadPct: 90,
    maintenance: false, maintenanceNote: '', notes: 'Evaluation and inference server.',
    telemetry: {
      reportedAt: nowMs - 15000, source: 'agent', agentStatus: 'ok', error: '',
      gpus: makeGpus(3, 'NVIDIA L40S 48GB', 49152, { 0: { utilPct: 55, memUsedMb: 24576, tempC: 61, powerW: 220, processes: 1 } }),
      host: { cpuLoad1: 6.0, cpuLoad5: 5.4, cpuCores: 64, memUsedGb: 120, memTotalGb: 256, diskUsedPct: 52, uptimeSec: 86400 * 32 },
    },
    createdAt: nowMs, updatedAt: nowMs, updatedBy: 'pi@example.com',
  });
  for (const [id, name, email, category, role] of people) {
    set('people/' + id, { name, email, slackId: id });
    if (category === undefined) continue;   // Nell: no record yet
    const m = { name, email, role, institution: 'UCL', interests: 'reinforcement learning', pillars: ['Core Algorithmic Innovation Questioning the Foundations of the Field'],
      startDate: '2026-10-01', contact: 'Pat PI', invitedBy: { email: 'pi@example.com', name: 'Pat PI', status: 'confirmed' } };
    if (role !== 'PI' && role !== 'Collaborator') m.endDate = '2029-09-30';
    if (category) m.category = category;
    if (role === 'PI') { delete m.invitedBy; m.contact = ''; }
    set('members/' + email, m);
  }
  // Moves between groups, for Network's Lineage: Ines asked for BOLD-associate, then a PI moved her up on People.
  const day = 86400000, t0 = Date.now() - 30 * day;
  set('groupRequests/seed-ines', { email: 'internal@example.com', name: 'Ines Internal', from: 'pan', to: 'associate', note: '', terms: 'Stand-in terms.', acceptedAt: t0, status: 'approved', at: t0, decidedBy: 'pi@example.com', decidedByName: 'Pat PI', decidedAt: t0 + day });
  set('groupMoves/seed-ines', { email: 'internal@example.com', from: 'associate', to: 'internal', by: 'pi@example.com', at: t0 + 10 * day, via: '' });
  set('groupRequests/seed-ari', { email: 'associate@example.com', name: 'Ari Associate', from: 'pan', to: 'associate', note: '', terms: 'Stand-in terms.', acceptedAt: t0, status: 'approved', at: t0, decidedBy: 'pi@example.com', decidedByName: 'Pat PI', decidedAt: t0 + 2 * day });
  // Requests to join BOLD naming Pat as inviting them (Requests › Sign up, as Pat PI): Robin's to try
  // Propose changes on (#261); Sam's with changes proposed already, its applicant's link printed below
  // (a fixed demo key: the test copy has no Gmail to send it).
  const joinPat = { id: 'UTESTPI', name: 'Pat PI', email: 'pi@example.com', status: 'pending' };
  set('joinRequests/seedrobin', { name: 'Robin Rivers', email: 'robin@example.com', institution: 'Imperial', role: 'Visitor', contact: 'Pat PI', contactEmail: 'pi@example.com',
    invitedBy: joinPat, interests: 'world models, robotics', basedIn: 'London', pronouns: 'they/them', links: 'https://example.com/robin', startDate: '2026-11-15', endDate: '2027-02-15',
    pillars: ['Robust Adaptation and Learning incl. in Embodied Envs (RL, Open-Ended Learning, Robotics)'], listOnWebsite: false, feedback: 'balanced', status: 'open', at: Date.now() - 2 * day });
  set('joinRequests/seedsam', { name: 'Sam Second', email: 'sam@example.com', institution: 'UCL', role: 'Visitor', contact: 'Pat PI', contactEmail: 'pi@example.com',
    invitedBy: joinPat, interests: 'multi-agent RL', basedIn: 'London', startDate: '2026-11-10', endDate: '', pillars: [], listOnWebsite: false, feedback: '', status: 'open', at: Date.now() - 3 * day,
    changes: { status: 'asked', proposed: { role: 'PhD student', endDate: '2030-09-30' }, note: 'You’re starting your PhD with us, so let’s have you as a PhD student.', by: 'pi@example.com', byName: 'Pat PI',
      at: Date.now() - day, keyHash: require('crypto').createHash('sha256').update(DEMO_JOIN_KEY).digest('hex'), emailed: true, error: '' } });
  // A test account (Linked accounts) of Pat's: on no graph (#227).
  set('people/UTESTTA', { name: 'Pat PI (test)', email: 'pat.test@example.com', slackId: 'UTESTTA' });
  const agents = require('../functions/agent-list');
  agents.AGENTS.forEach((x) => { const r = agents.recordsOf(x, nowMs); set('people/' + agents.personId(x.id), r.person); set('members/' + r.member.email, r.member); });
  set('members/pat.test@example.com', { name: 'Pat PI (test)', email: 'pat.test@example.com', test: true, testOf: 'pi@example.com', category: 'pan', categoryBy: 'pi@example.com', categoryAt: t0,
    invitedBy: { email: 'pi@example.com', name: 'Pat PI', status: 'confirmed' } });
  require('../functions/conversation-topics').starters.forEach(({ id, name, icon }) => set('conversationTopics/' + id, { name, icon }));
  // Seed these as imported comments, whose count is already stored on the post.
  const msg = (id, parent, who, name, body, mins) => set('conversations/seed-chat/messages/' + id, { parent, body, name, createdBy: who, at: Date.now() - mins * 60000, source: 'comment', viaAgent: false, votes: {}, private: false });
  set('conversations/seed-chat', { topicId: 'about-bold', title: 'Should we pool compute for the Q1 runs?', body: 'Three projects need big runs in January. One booking, or each their own?', name: 'Ines Internal', createdBy: 'internal@example.com',
    at: Date.now() - 300 * 60000, lastAt: Date.now() - 240 * 60000, source: 'bold', viaAgent: false, votes: {}, replies: 6, private: false });
  msg('m1', 'seed-chat', 'pi@example.com', 'Pat PI', 'One booking: it’s cheaper, and we can share the queue.', 290);
  msg('m2', 'm1', 'associate@example.com', 'Ari Associate', 'Who decides the order of the runs, then?', 280);
  msg('m3', 'm2', 'internal@example.com', 'Ines Internal', 'Deadlines first, then whoever booked earliest.', 270);
  msg('m4', 'm3', 'pi@example.com', 'Pat PI', 'Fine by me. And for runs with no deadline?', 260);
  msg('m5', 'm4', 'associate@example.com', 'Ari Associate', 'Round robin, a day each.', 250);
  msg('m6', 'm4', 'internal@example.com', 'Ines Internal', 'Or by how long they’ve waited.', 240);
  let parts = [{ id: 'who-is-bold', section: 'People', title: 'Who is BOLD', body: STAND_IN_WHO }];
  if (process.env.BOLDIQUETTE_PARTS) {
    const j = JSON.parse(fs.readFileSync(process.env.BOLDIQUETTE_PARTS, 'utf8'));
    parts = (j.parts || j).map((p) => ({ id: p.id, section: p.section || '', title: p.title || '', body: p.body || '' }));
  }
  set('handbook/boldiquette', { title: 'BOLDiquette', description: 'The local test copy’s BOLDiquette.', parts });
  set('guides/get-started-at-bold', { title: 'Get started at BOLD', description: 'Getting set up at BOLD.', parts: [
    { id: 'everyone', section: 'BOLD', title: 'Checklist', body: '- Ask to join on BOLD.OS\n- Fill in your profile\n- Read the BOLDiquette' }] });
  const meeting = (day) => ({ day, time: '15:00', minutes: 60, every: 1 });
  set('eventSeries/reading-group', { id: 'reading-group', kind: 'meeting', title: 'BOLD Reading Group', description: 'Papers, every week.', hidden: false, visibleTo: 'internal',
    invite: { mode: 'join' }, requiredFor: 'internal', meeting: { day: 'MO', time: '16:00', minutes: 60, every: 1 }, eventStart: '2026-01-05', page: 'reading-group.html',
    joined: ['internal@example.com'], organisers: ['pi@example.com'], createdBy: 'pi@example.com' });
  // The reading group's rota (reading-group.html; functions/group-rota.js): Pat organises it. Six more people
  // on the roster (no accounts to sign in with), of three institutions, for its pool and for drawing a rota;
  // Ari nominates themself and asks for the open session. One published season: two sessions held, then Ines next Monday with her paper,
  // Sol the Monday after with none yet, an open session, and Noor.
  const RG = 'reading-group', students = [['UDEMO01', 'Sol Sample', 'UCL'], ['UDEMO02', 'Noor Nominal', 'Oxford'], ['UDEMO03', 'Kit Example', 'Oxford'],
    ['UDEMO04', 'Bo Placeholder', 'Imperial'], ['UDEMO05', 'Rae Madeup', 'Imperial'], ['UDEMO06', 'Lux Standin', 'UCL']];
  for (const [id, name, institution] of students) {
    const email = id.toLowerCase() + '@example.com';
    set('people/' + id, { name, email, slackId: id });
    set('members/' + email, { name, email, role: 'PhD student', institution, category: 'internal', startDate: '2026-10-01', endDate: '2029-09-30', contact: 'Pat PI' });
  }
  const added = { at: nowMs, by: 'pi@example.com' }, inPool = {};
  ['UTESTIN'].concat(students.map((x) => x[0])).forEach((id) => { inPool[id] = added; });
  // Mondays, counted from this week's (London's date is near enough for demo data): -2 and -1 are held.
  const monday = (weeks) => { const d = new Date(); d.setUTCHours(12, 0, 0, 0); d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7 + 7 * weeks); return d.toISOString().slice(0, 10); };
  const made = { createdAt: nowMs, createdBy: 'pi@example.com', updatedAt: nowMs, updatedBy: 'pi@example.com' };
  set('groupMeetingSeasons/rg-demo', { series: RG, label: 'Demo term', regularTime: 'Mondays 16:00', location: 'The seminar room', rotationDescription: '', publicationState: 'published', told: 'skipped', ...made });
  const session = (weeks, presenter, paper) => {
    const date = monday(weeks);
    set('groupRotaMeetings/' + RG + '-' + date, { series: RG, date, seasonId: 'rg-demo', location: '', status: 'scheduled', origin: 'site', ...made });
    set('groupRotaSlots/' + RG + '-' + date + '-slot-1', { seriesId: RG, meetingId: date, date, slotNumber: 1, presenterSlackId: presenter, legacyMemberId: '', legacyName: '',
      topic: '', projectId: '', slidesUrl: '', paperUrl: '', abstract: '', why: '', outcome: presenter && weeks < 0 ? 'presented' : 'unconfirmed', revision: paper ? 1 : 0, origin: 'site', ...made, ...(paper || {}) });
  };
  const paper = (n) => ({ topic: 'A made-up paper, number ' + n, paperUrl: 'https://example.org/paper-' + n, abstract: 'What made-up paper ' + n + ' sets out to show, and what it finds.',
    why: 'It bears on what we do, and its experiments are worth a careful look.' });
  session(-2, 'UDEMO03', paper(1));
  session(-1, 'UDEMO04', paper(2));
  session(1, 'UTESTIN', paper(3));
  session(2, 'UDEMO01');
  session(3, '');
  session(4, 'UDEMO02');
  // Ari has put themself forward, and asks to present at the open session: Pat approves or declines.
  set('groupRotaPools/' + RG, { members: inPool, nominations: { UTESTAS: { at: nowMs } }, requests: { [RG + '-' + monday(3) + '-slot-1']: { UTESTAS: { at: nowMs, revision: 0 } } } });
  set('eventSeries/group-meeting', { id: 'group-meeting', kind: 'meeting', title: 'Group meeting', description: 'The lab, every week.', hidden: false, visibleTo: 'internal',
    invite: { mode: 'join' }, requiredFor: 'internal', meeting: meeting('MO'), joined: ['internal@example.com'], organisers: ['pi@example.com'], createdBy: 'pi@example.com' });
  set('eventSeries/hamming', { id: 'hamming', kind: 'meeting', title: 'Hamming Sessions', description: 'What are the important problems?', hidden: false, visibleTo: 'internal',
    invite: { mode: 'group', group: 'internal' }, requiredFor: 'internal', meeting: meeting('WE'), joined: [], organisers: ['pi@example.com'], createdBy: 'pi@example.com' });
  // Who sees which (visibleTo): the Festival anyone, even signed out; Collaboration week associates and above.
  set('eventSeries/bold-festival', { id: 'bold-festival', kind: 'editions', title: 'Festival', description: 'BOLD’s festival.', hidden: false, visibleTo: 'public',
    cadence: { every: 12, unit: 'month' }, inviteGroup: 'none', joined: [], organisers: ['pi@example.com'], createdBy: 'pi@example.com' });
  set('events/bold-festival-2027-06-01', { slug: 'bold-festival-2027-06-01', series: 'bold-festival', title: 'Festival', hidden: false, visibleTo: 'public', startDate: '2027-06-01', endDate: '2027-06-03', place: 'Oxford', createdBy: 'pi@example.com' });
  set('eventSeries/collaboration-week', { id: 'collaboration-week', kind: 'editions', title: 'Collaboration week', description: 'A week of working together.', hidden: false, visibleTo: 'associate',
    cadence: { every: 12, unit: 'month' }, inviteGroup: 'associate', joined: [], organisers: ['pi@example.com'], createdBy: 'pi@example.com' });
  set('events/collaboration-week-2027-03-01', { slug: 'collaboration-week-2027-03-01', series: 'collaboration-week', title: 'Collaboration week', hidden: false, visibleTo: 'associate', startDate: '2027-03-01', endDate: '2027-03-05', place: 'London', createdBy: 'pi@example.com' });
  const card = (title, by, name) => ({ title, pid: title.toLowerCase().replace(/\W+/g, '-'), submittedBy: { name, email: by }, authors: [{ name, email: by }], authorEmails: [by],
    keywords: ['rl'], badges: [], abstract: 'A made-up project for the test copy.', status: 'ongoing', createdAt: Date.now() });
  set('projects/diverging-runs', card('Diverging runs', 'internal@example.com', 'Ines Internal'));
  set('projectWorkspaces/diverging-runs', { members: ['internal@example.com', 'associate@example.com'], joined: ['associate@example.com'], startedAt: Date.now() });
  set('projects/world-models', card('World models', 'pi@example.com', 'Pat PI'));
  set('projectWorkspaces/world-models', { members: ['pi@example.com'], joined: [], startedAt: Date.now() });
  // Unprompted Replies (functions/sofya-watch.js): made-up, as Jude doesn't run here.
  const hour = 3600000, SITE = 'https://bold-lab-ai.github.io/bold-os/';
  const talk = (id, title, body, name, email, hours) => set('conversations/' + id, { topicId: 'about-bold', title, body, name, createdBy: email, at: Date.now() - hours * hour, lastAt: Date.now() - hours * hour, source: 'site', viaAgent: false, votes: {}, replies: 0, private: false });
  talk('seed-gpu', 'Where do I ask for GPU time?', 'I’d like to run a small sweep next week, about 40 GPU hours. Who do I ask, or is there a form?', 'Nell New', 'new@example.com', 6);
  talk('seed-deadline', 'Reading group this week', 'Reminder: the reading group is on Friday at 15:00. Ari is presenting.', 'Ari Associate', 'associate@example.com', 9);
  talk('seed-papers', 'Favourite paper this month?', 'Mine is the one on open-ended learning. What did everyone else enjoy?', 'Ines Internal', 'internal@example.com', 20);
  const watch = (id, r) => set('sofyaWatch/' + id, Object.assign({ kind: 'message', mid: '', project: '', marks: {}, judgedAt: Date.now(), evidence: [], answer: '', reason: '' }, r));
  watch('m-seed-gpu-post', { pid: 'seed-gpu', title: 'Where do I ask for GPU time?', name: 'Nell New', by: 'new@example.com', excerpt: 'I’d like to run a small sweep next week, about 40 GPU hours. Who do I ask, or is there a form?', at: Date.now() - 6 * hour, state: 'spoke',
    reason: 'question', why: 'A direct question nobody had answered, and a page answers it.', evidence: [SITE + 'gpu-servers.html'],
    answer: 'You can ask for GPU time with your project: open it and set its GPU hours. The [GPU servers page](' + SITE + 'gpu-servers.html) shows which are free now.' });
  watch('m-seed-deadline-post', { marks: { 'seed-ines': { should: 'yes', rating: 'up', name: 'Ines Internal', at: Date.now() }, 'seed-ari': { should: 'no', rating: 'down', name: 'Ari Associate', at: Date.now() }, 'seed-nell': { should: 'yes', rating: '', name: 'Nell New', at: Date.now() } }, pid: 'seed-deadline', title: 'Reading group this week', name: 'Ari Associate', by: 'associate@example.com', excerpt: 'Reminder: the reading group is on Friday at 15:00. Ari is presenting.', at: Date.now() - 9 * hour, state: 'spoke',
    reason: 'mistake', why: 'It says Friday, and the calendar says Thursday.', evidence: [SITE + 'series.html?series=reading-group'],
    answer: 'The [reading group](' + SITE + 'series.html?series=reading-group) is on Thursdays at 15:00. Has this week’s moved?' });
  watch('j-world-models', { kind: 'project', pid: '', project: 'world-models', title: 'World models', name: 'Pat PI', by: 'pi@example.com', excerpt: 'A made-up project for the test copy.', at: Date.now() - 12 * hour, state: 'spoke',
    reason: 'overlap', why: 'Both projects study the same training failures, and share nobody.', evidence: [SITE + 'project.html#id=diverging-runs'],
    answer: 'This looks close to [Diverging runs](' + SITE + 'project.html#id=diverging-runs), led by Ines Internal. Worth a word with them before you start?' });
  watch('m-seed-papers-post', { pid: 'seed-papers', title: 'Favourite paper this month?', name: 'Ines Internal', by: 'internal@example.com', excerpt: 'Mine is the one on open-ended learning. What did everyone else enjoy?', at: Date.now() - 20 * hour, state: 'quiet',
    why: 'It asks people for their taste: no page answers that.' });
  watch('m-seed-chat-m3', { pid: 'seed-chat', mid: 'm3', title: 'Should we pool compute for the Q1 runs?', name: 'Ines Internal', by: 'internal@example.com', excerpt: 'Deadlines first, then whoever booked earliest.', at: Date.now() - 270 * 60000, state: 'quiet',
    why: 'People are working it out between them.' });
  await b.commit();
  console.log('Seeded the demo project: 5 accounts, Who is BOLD (' + (process.env.BOLDIQUETTE_PARTS ? 'the real one, from your file' : 'a stand-in') + '), 5 series, 2 events, 2 projects, 2 requests to join (Pat decides them).');
  console.log('Sam’s link to the changes Pat proposed: http://localhost:8150/join.html?changes=seedsam&key=' + DEMO_JOIN_KEY);
})().catch((e) => { console.error(e); process.exit(1); });
