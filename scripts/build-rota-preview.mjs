#!/usr/bin/env node
// Build a local preview from a saved rota snapshot or a local export.
// No network calls, Firebase SDK, or production writes.
import { readFile, readdir, writeFile } from 'node:fs/promises';

const sourcePath = process.argv[2];
let docs;
if (!sourcePath) {
  const previous = await readFile('_site/group-meetings-preview.html', 'utf8').catch(() => {
    throw new Error('No local preview snapshot. Pass the path to a saved rota export.');
  });
  const match = previous.match(/const data = (.*);\n/);
  if (!match) throw new Error('Could not read the local preview snapshot.');
  docs = JSON.parse(match[1]);
} else {
const source = JSON.parse(await readFile(sourcePath, 'utf8'));
if (!source.scheduleId || !Array.isArray(source.meetings) || !Array.isArray(source.members) || !Array.isArray(source.changes)) {
  throw new Error('The saved rota export does not contain the expected meeting, member and change lists.');
}
docs = {
  groupMeetings: [], events: [], groupRotaSlots: [], groupRotaMembers: [], people: [],
  groupMeetingSeasons: [], projectWorkspaces: [], changelog: [],
};
for (const meeting of source.meetings) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(meeting.date) || !Array.isArray(meeting.slots)) throw new Error('Invalid meeting in source rota.');
  docs.groupMeetings.push([meeting.date, {
    date: meeting.date, seasonId: source.scheduleId, format: meeting.format,
    startTime: meeting.meetingTime, durationMinutes: meeting.durationMinutes,
    timeZone: meeting.timeZone || 'Europe/London', location: 'Oxford',
    status: meeting.skipped ? 'skipped' : 'scheduled', skipReason: meeting.skipReason || '', origin: 'import',
  }]);
  meeting.slots.forEach((slot, index) => {
    const presenterId = slot.presenterId || '';
    docs.groupRotaSlots.push([slot.id, {
      meetingId: meeting.date, date: meeting.date, slotNumber: index + 1,
      format: meeting.format, presenterSlackId: presenterId ? `preview-${presenterId}` : '',
      legacyMemberId: presenterId, legacyName: slot.presenter || '', topic: slot.topic || '',
      slidesUrl: '', projectId: '', outcome: 'unconfirmed', revision: slot.version || 0, origin: 'import',
    }]);
  });
}
for (const member of source.members) {
  const id = `preview-${member.id}`;
  docs.groupRotaMembers.push([id, { active: member.active !== false, category: member.memberType || 'associate', legacyMemberId: member.id }]);
  docs.people.push([id, { slackId: id, name: member.name }]);
}
docs.groupMeetingSeasons.push([source.scheduleId, { label: source.scheduleId, regularTime: '11:00', location: 'Oxford' }]);
for (const change of source.changes) {
  const details = [];
  for (const [key, label] of [['presenterChange', 'Presenter'], ['topicChange', 'Topic']]) {
    const diff = change[key];
    if (diff) details.push(`${label}: ${diff.from || '(empty)'} → ${diff.to || '(empty)'}`);
  }
  docs.changelog.push([`source-change-${change.id}`, {
    at: Date.parse(change.changedAt), by: null, note: details.join('; ') || 'Slot details saved',
    kind: 'edited', collection: 'groupRotaSlots', docId: change.slotId,
    date: change.meetingDate, slotNumber: change.slotNumber,
  }]);
}
}
// The preview keeps groupMeetings for its local action mock; the page reads
// the same dates as event editions, matching the live rota's source.
docs.events = docs.groupMeetings.map(([date, meeting]) => ['preview-group-meetings-' + date, {
  ...meeting, slug: 'preview-group-meetings-' + date, series: 'preview-group-meetings',
  startDate: date, endDate: date, title: 'Group meetings', page: 'group-meetings.html',
  hidden: false, visibleTo: 'internal', inviteGroup: 'none',
}]);

const inlineJson = JSON.stringify(docs).replace(/</g, '\\u003c');
const photoFiles = await readdir('_site/assets/img/rota-profiles').catch(() => []);
const localPhotos = photoFiles.filter(file => /^[a-z0-9-]+\.webp$/.test(file)).map(file => file.slice(0, -5));
const mock = `const data = ${inlineJson};\nconst localPhotos = new Set(${JSON.stringify(localPhotos)});\n` + String.raw`
window.ROTA_LOCAL_PREVIEW = true;
const docs = items => ({ docs: items.map(([id, data]) => ({ id, data: () => data })), empty: !items.length });
const previewUser = { displayName: 'Sam', email: 'sam@local.preview.invalid' };
const previewSlackId = (data.people.find(([, person]) => person.name === 'Samuel Simons') || [])[0] || '';
const previewOrganiser = new URLSearchParams(location.search).get('view') === 'organisers';
const previewStorageKey = 'bold-rota-preview-slots-v1';
const previewMeetingKey = 'bold-rota-preview-meetings-v1';
const previewProjectId = 'local-example-project';
data.projectWorkspaces.push([previewProjectId, { id: previewProjectId, cardId: previewProjectId, title: 'Example project', members: [previewUser.email] }]);
try {
  const savedMeetings = JSON.parse(localStorage.getItem(previewMeetingKey) || 'null');
  if (savedMeetings && Array.isArray(savedMeetings.meetings) && Array.isArray(savedMeetings.slots)) {
    data.groupMeetings = savedMeetings.meetings;
    data.groupRotaSlots = savedMeetings.slots;
  }
} catch (_) {}
let savedSlots = {};
try { savedSlots = JSON.parse(localStorage.getItem(previewStorageKey) || '{}') || {}; } catch (_) {}
for (const [id, slot] of data.groupRotaSlots) {
  const saved = savedSlots[id];
  if (saved && typeof saved === 'object') {
    for (const key of ['slotType', 'presenterSlackId', 'legacyMemberId', 'legacyName', 'topic', 'slidesUrl', 'projectId', 'revision']) {
      if (Object.prototype.hasOwnProperty.call(saved, key)) slot[key] = saved[key];
    }
  }
}
const savePreviewSlot = (id, slot) => {
  savedSlots[id] = Object.fromEntries(['slotType', 'presenterSlackId', 'legacyMemberId', 'legacyName', 'topic', 'slidesUrl', 'projectId', 'revision'].map(key => [key, slot[key]]));
  try { localStorage.setItem(previewStorageKey, JSON.stringify(savedSlots)); } catch (_) {}
};
const savePreviewMeetings = () => {
  try { localStorage.setItem(previewMeetingKey, JSON.stringify({ meetings: data.groupMeetings, slots: data.groupRotaSlots })); } catch (_) {}
};
const previewUntouched = slot => slot.slotType !== 'discussion' && slot.origin === 'site' && slot.revision === 0 && !slot.presenterSlackId && !slot.legacyMemberId && !slot.legacyName && !slot.topic && !slot.projectId && !slot.slidesUrl && !slot.pendingActionId && (!slot.outcome || slot.outcome === 'unconfirmed');
const previewEvents = () => data.groupMeetings.map(([date, meeting]) => ['preview-group-meetings-' + date, {
  ...meeting, slug: 'preview-group-meetings-' + date, series: 'preview-group-meetings',
  startDate: date, endDate: date, title: 'Group meetings', page: 'group-meetings.html',
  hidden: false, visibleTo: 'internal', inviteGroup: 'none',
}]);
const previewAccess = () => ({ slackId: previewSlackId, seriesId: 'preview-group-meetings', registered: false, eligible: false, admin: previewOrganiser, preview: true, swaps: [], people: data.people.map(([id, p]) => ({ slackId: id, name: p.name })), reason: 'Other changes are unavailable in the local preview' });
const previewSnapshot = () => ({
  meetings: previewEvents().map(([id, meeting]) => ({ id, ...meeting })),
  slots: data.groupRotaSlots.map(([id, slot]) => ({ id, ...slot })),
  members: data.groupRotaMembers.map(([id, member]) => ({ id, ...member })),
  seasons: data.groupMeetingSeasons.map(([id, season]) => ({ id, ...season })),
});
const previewCallable = (name, request = {}) => {
  if (name === 'groupRotaPage') return Promise.resolve({ data: { access: previewAccess(), snapshot: previewSnapshot() } });
  if (name === 'groupRotaAccess') return Promise.resolve({ data: previewAccess() });
  if (name === 'groupRotaSnapshot') return Promise.resolve({ data: previewSnapshot() });
  if (name === 'groupRotaDeleteMeeting') {
    const date = String(request.date || ''), meeting = data.groupMeetings.find(([id]) => id === date);
    if (!previewOrganiser || !meeting || meeting[1].origin !== 'site' || !data.groupRotaSlots.filter(([, slot]) => slot.meetingId === date).every(([, slot]) => previewUntouched(slot))) return Promise.reject(new Error('Only a new meeting with untouched open slots can be removed.'));
    for (const [id, slot] of data.groupRotaSlots) if (slot.meetingId === date) delete savedSlots[id];
    try { localStorage.setItem(previewStorageKey, JSON.stringify(savedSlots)); } catch (_) {}
    data.groupMeetings = data.groupMeetings.filter(([id]) => id !== date);
    data.groupRotaSlots = data.groupRotaSlots.filter(([, slot]) => slot.meetingId !== date);
    savePreviewMeetings();
    return Promise.resolve({ data: { ok: true } });
  }
  if (name === 'moveMeeting') {
    const date = String(request.date || ''), meeting = data.groupMeetings.find(([id]) => id === date);
    const now = new Date().toLocaleString('sv-SE', { timeZone: 'Europe/London', hour12: false }).replace(' ', 'T').slice(0, 16);
    if (!previewOrganiser || request.kind !== 'series' || request.id !== 'preview-group-meetings' || request.scope !== 'once' || !request.to || request.to.cancelled !== true || !meeting || meeting[1].status === 'skipped' || date + 'T' + (meeting[1].startTime || '00:00') <= now) return Promise.reject(new Error('Only an upcoming meeting can be skipped.'));
    meeting[1].status = 'skipped';
    savePreviewMeetings();
    return Promise.resolve({ data: { ok: true } });
  }
  if (name === 'groupRotaSaveMeeting') {
    const date = String(request.date || ''), count = Number(request.slotCount), seasonId = String(request.seasonId || ''), locationText = String(request.location || '').trim();
    const parsed = /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(date + 'T12:00:00Z') : null;
    if (!previewOrganiser || !parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date || parsed.getUTCDay() !== 1 || !Number.isInteger(count) || count < 1 || count > 12 || locationText.length > 200 || !data.groupMeetingSeasons.some(([id]) => id === seasonId)) return Promise.reject(new Error('Choose a Monday, a season and 1–12 presentation slots.'));
    const existing = data.groupMeetings.find(([id]) => id === date);
    const current = data.groupRotaSlots.filter(([, slot]) => slot.meetingId === date);
    const difference = count - current.length;
    if (difference < 0) {
      const removable = current.filter(([, slot]) => previewUntouched(slot)).sort((a, b) => b[1].slotNumber - a[1].slotNumber);
      if (removable.length < -difference) return Promise.reject(new Error('Only untouched open slots can be removed.'));
      const removed = new Set(removable.slice(0, -difference).map(([id]) => id));
      data.groupRotaSlots = data.groupRotaSlots.filter(([id]) => !removed.has(id));
    } else if (difference > 0) {
      const used = new Set(current.map(([, slot]) => slot.slotNumber));
      let added = 0;
      for (let number = 1; number <= 12 && added < difference; number++) {
        if (used.has(number)) continue;
        data.groupRotaSlots.push([date + '-slot-' + number, { meetingId: date, date, slotNumber: number, presenterSlackId: '', legacyMemberId: '', legacyName: '', topic: '', slidesUrl: '', projectId: '', outcome: 'unconfirmed', revision: 0, origin: 'site' }]);
        added++;
      }
    }
    if (existing) Object.assign(existing[1], { seasonId, location: locationText });
    else data.groupMeetings.push([date, { date, seasonId, location: locationText, startTime: '11:00', status: 'scheduled', origin: 'site' }]);
    savePreviewMeetings();
    return Promise.resolve({ data: { ok: true } });
  }
  const entry = data.groupRotaSlots.find(([id]) => id === request.slotId);
  if (!entry || !previewSlackId) return Promise.reject(new Error('This preview slot is unavailable.'));
  const [id, slot] = entry;
  const meeting = (data.groupMeetings.find(([date]) => date === slot.meetingId) || [])[1];
  const currentLondonTime = new Date().toLocaleString('sv-SE', { timeZone: 'Europe/London', hour12: false }).replace(' ', 'T').slice(0, 16);
  const upcoming = meeting && meeting.status !== 'skipped' && meeting.date + 'T' + (meeting.startTime || '00:00') > currentLondonTime;
  if (name === 'groupRotaConfigureSlot') {
    const slotType = String(request.slotType || ''), title = String(request.topic || '').trim();
    if (!previewOrganiser || !upcoming || slot.revision !== request.revision || slot.pendingActionId || !['presentation', 'discussion'].includes(slotType) || title.length > 140 || slotType === 'discussion' && !title || slot.slotType !== 'discussion' && (slot.presenterSlackId || slot.legacyMemberId || slot.legacyName || slot.topic || slot.projectId || slot.slidesUrl) || slotType === 'presentation' && slot.slotType !== 'discussion') return Promise.reject(new Error('Choose an empty upcoming slot and give the discussion a title.'));
    Object.assign(slot, { slotType, topic: slotType === 'discussion' ? title : '', revision: slot.revision + 1 });
    savePreviewSlot(id, slot);
    return Promise.resolve({ data: { ok: true } });
  }
  if (name === 'groupRotaDeleteSlot') {
    if (!previewOrganiser || !(previewUntouched(slot) || slot.slotType === 'discussion' && slot.origin === 'site' && upcoming && !slot.pendingActionId)) return Promise.reject(new Error('Only an untouched open slot or a new BOLD discussion can be removed.'));
    delete savedSlots[id];
    try { localStorage.setItem(previewStorageKey, JSON.stringify(savedSlots)); } catch (_) {}
    data.groupRotaSlots = data.groupRotaSlots.filter(([slotId]) => slotId !== id);
    savePreviewMeetings();
    return Promise.resolve({ data: { ok: true } });
  }
  if (name === 'groupRotaClaim') {
    if (!upcoming || slot.slotType === 'discussion' || slot.presenterSlackId || slot.legacyMemberId || slot.legacyName || slot.pendingActionId || data.groupRotaSlots.some(([, other]) => other.meetingId === slot.meetingId && other.presenterSlackId === previewSlackId)) return Promise.reject(new Error('This slot is not open for claims.'));
    Object.assign(slot, { presenterSlackId: previewSlackId, legacyMemberId: '', legacyName: '', topic: '', slidesUrl: '', projectId: '', outcome: 'unconfirmed', revision: (slot.revision || 0) + 1 });
    savePreviewSlot(id, slot);
    return Promise.resolve({ data: { ok: true } });
  }
  if (name === 'groupRotaEdit') {
    const topic = String(request.topic || '').trim(), slidesUrl = String(request.slidesUrl || '').trim(), projectId = String(request.projectId || '').trim();
    if (slot.slotType === 'discussion' || slot.presenterSlackId !== previewSlackId || slot.revision !== request.revision || slot.pendingActionId || topic.length > 140 || slidesUrl.length > 2000 || (slidesUrl && !/^https:\/\/[^\s]+$/i.test(slidesUrl)) || (projectId && !data.projectWorkspaces.some(([project]) => project === projectId))) return Promise.reject(new Error('Check the title, project and HTTPS slides URL.'));
    Object.assign(slot, { topic, slidesUrl, projectId, revision: slot.revision + 1 });
    savePreviewSlot(id, slot);
    return Promise.resolve({ data: { ok: true } });
  }
  if (name === 'groupRotaRecuse') {
    const reason = String(request.reason || '').trim();
    if (slot.presenterSlackId !== previewSlackId || !upcoming || slot.revision !== request.revision || slot.pendingActionId || !reason || reason.length > 2000) return Promise.reject(new Error('This slot cannot be declined now. Give a reason and try again.'));
    Object.assign(slot, { presenterSlackId: '', legacyMemberId: '', legacyName: '', topic: '', slidesUrl: '', projectId: '', outcome: 'unconfirmed', revision: slot.revision + 1 });
    savePreviewSlot(id, slot);
    return Promise.resolve({ data: { ok: true } });
  }
  return Promise.reject(new Error('This action is unavailable in the local preview.'));
};
window.BOLD = {
  getAuth: () => true, getApp: () => ({}), authHint: () => null,
  visibleLevels: () => ['internal'],
  confirmAction: () => Promise.resolve(true), confirmAlways: () => Promise.resolve(true),
  photo: { mountMany: nodes => nodes.forEach(node => {
    const slug = String(node.dataset.name || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    if (!localPhotos.has(slug)) return;
    const img = document.createElement('img');
    img.className = 'is-loaded'; img.alt = ''; img.loading = 'lazy';
    img.src = 'assets/img/rota-profiles/' + slug + '.webp';
    node.classList.add('member-photo'); node.appendChild(img);
  }) },
  escapeHtml: value => String(value == null ? '' : value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]),
  switchTab: (_bar, _container, change) => change(),
  onUser: callback => setTimeout(() => callback(previewUser), 0),
  mountMasthead: () => { document.getElementById('authRegion').textContent = 'Sam · Local signed-in preview'; },
  mountShell: () => {
    document.getElementById('shell').hidden = false;
    document.getElementById('pageGate').hidden = true;
  },
};
window.BoldMarkdown = { render: value => '<p>' + BOLD.escapeHtml(value) + '</p>' };
const previewCollection = name => {
  const query = { get: () => Promise.resolve(docs(data[name] || [])), where: () => query,
    orderBy: () => query, startAfter: () => query, limit: () => query,
    doc: () => ({ get: () => Promise.resolve({ exists: false, data: () => ({}) }) }) };
  return query;
};
window.previewFirebase = {
  firestore: () => ({ collection: previewCollection }),
  app: () => ({ functions: () => ({ httpsCallable: name => request => previewCallable(name, request) }) }),
};
document.addEventListener('click', event => {
  const link = event.target.closest('a[href]');
  if (!link) return;
  const url = new URL(link.href);
  if (link.hasAttribute('data-rota-slides-link') && url.protocol === 'https:') return;
  if (url.origin === location.origin && url.pathname.endsWith('/group-meetings.html')) {
    event.preventDefault();
    location.href = 'group-meetings-preview.html' + url.search + url.hash;
  } else if (url.origin === location.origin && url.pathname.endsWith('/person.html')) {
    event.preventDefault();
    const message = document.getElementById('rotaMessage');
    message.textContent = 'Member profiles are unavailable in this offline preview.';
    message.hidden = false;
  } else if (url.origin === location.origin && url.pathname.endsWith('/project.html')) {
    event.preventDefault();
    if (new URLSearchParams(url.hash.slice(1)).get('id') === previewProjectId) location.href = 'group-meetings-project-preview.html';
    else {
      const message = document.getElementById('rotaMessage');
      message.textContent = 'This project page is unavailable in the offline preview.';
      message.hidden = false;
    }
  } else if (url.origin !== location.origin || !url.pathname.endsWith('/group-meetings-preview.html')) {
    event.preventDefault();
  }
});
document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('rotaPreviewReset').addEventListener('click', () => {
    try { localStorage.removeItem(previewStorageKey); localStorage.removeItem(previewMeetingKey); } catch (_) {}
    location.reload();
  });
  const shell = document.getElementById('shell');
  const toggle = document.getElementById('navToggle');
  toggle.addEventListener('click', () => {
    const open = shell.classList.toggle('is-nav-open');
    toggle.setAttribute('aria-expanded', String(open));
  });
  document.getElementById('sidebarBackdrop').addEventListener('click', () => {
    shell.classList.remove('is-nav-open'); toggle.setAttribute('aria-expanded', 'false');
  });
  document.getElementById('sidebarCollapse').addEventListener('click', () => shell.classList.toggle('is-collapsed'));
  document.querySelectorAll('.nav-group-toggle').forEach(button => button.addEventListener('click', () => {
    const group = button.closest('.nav-group');
    group.classList.toggle('is-pinned');
    group.classList.toggle('is-shut', !group.classList.contains('is-pinned'));
  }));
});
`;

const pagePath = '_site/group-meetings.html';
let page = await readFile(pagePath, 'utf8');
page = page.replace(/<script src="https:\/\/www\.gstatic\.com\/firebasejs\/[^\"]+"><\/script>\n/g, '');
page = page.replace(/<link[^>]+href="https:\/\/fonts\.[^\"]+"[^>]*>\n/g, '');
page = page.replace(/<script>window\.BOLD_CONFIG = [^<]+<\/script>\n/, '');
page = page.replace(/<script src="assets\/js\/(?!pages\/group-meetings\.js)[^\"]+"><\/script>\s*/g, '');
page = page.replace(/assets\/js\/pages\/group-meetings\.js\?v=/, 'assets/js/pages/group-meetings-preview.js?v=');
page = page.replace('<p id="rotaMessage" role="status">', '<p class="rota-preview-note">Offline preview · Claims, talk details, meeting edits, skips and removals stay in this browser; other actions are unavailable. <button type="button" class="btn-text" id="rotaPreviewReset">Reset local changes</button></p>\n  <p id="rotaMessage" role="status">');
page = page.replace('</head>', '<style>.rota-preview-note { margin: .25rem 0 1rem; color: var(--muted); font: 12px/1.4 var(--sans); }</style>\n</head>');
page = page.replace('</head>', `<link rel="stylesheet" href="assets/fonts/rota-preview/fonts.css">\n<script>\n${mock}\n</script>\n</head>`);
if (page.includes('firebasejs/') || page.includes('window.BOLD_CONFIG') || page.includes('fonts.googleapis.com') || page.includes('fonts.gstatic.com') || page.includes('profile-photo.js') || /<script\s+src="(?!assets\/js\/pages\/group-meetings-preview\.js)/.test(page)) throw new Error('Could not isolate the preview from external services.');
let rotaScript = await readFile('src/assets/js/pages/group-meetings.js', 'utf8');
rotaScript = rotaScript.replaceAll('firebase.firestore(', 'previewFirebase.firestore(').replaceAll('firebase.app()', 'previewFirebase.app()');
rotaScript = rotaScript.replace('access && !access.eligible ? \'<p class="rota-alert">', 'access && !access.preview && !access.eligible ? \'<p class="rota-alert">');
rotaScript = rotaScript.replace('Eligibility has not been confirmed', 'Changes are unavailable in the local preview');
if (rotaScript.includes('firebase.firestore(') || rotaScript.includes('firebase.app()') || rotaScript.includes('var notice = access && !access.eligible')) throw new Error('Could not isolate the rota script from production data and access checks.');
await writeFile('_site/assets/js/pages/group-meetings-preview.js', rotaScript);
await writeFile('_site/group-meetings-preview.html', page);
await writeFile('_site/group-meetings-project-preview.html', `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Example project | Local BOLD.OS preview</title><link rel="stylesheet" href="assets/css/bold.css"><link rel="stylesheet" href="assets/fonts/rota-preview/fonts.css"><style>main{max-width:var(--content-max);margin:4rem auto;padding:0 var(--gutter)}.back-link{font:13px var(--sans)}.eyebrow{display:block;margin-top:2rem;font:12px var(--sans);text-transform:uppercase;letter-spacing:.12em;color:var(--muted)}</style></head>
<body><main><a class="back-link" href="group-meetings-preview.html">← Group meetings</a><span class="eyebrow">Local project preview</span><h1>Example project</h1><p>This example project lets you try adding and opening a project from the rota.</p></main></body></html>`);
console.log(`Created local preview from ${docs.groupMeetings.length} meetings, ${docs.groupRotaSlots.length} slots, ${docs.people.length} members and ${docs.changelog.length} changes.`);
