'use strict';

// GPU server telemetry heartbeat endpoint (gpuHeartbeat) and reporter key management
// (gpuServerToken) for gpu-servers.html.
//
// Security model:
// - Reporter keys (gpuTokens/{sha256}) are created and revoked only by callers with
//   `gpu-servers` edit access (BOLDiquette › Who can do what).
// - Only the SHA-256 hash is stored in Firestore (`gpuTokens` is deny-all to clients);
//   the raw `bold_gpu_...` token is shown once at creation.
// - Each key can be pinned to one `serverId` or left unscoped (empty string) to report
//   for any server in the fleet.
// - Heartbeat payloads are strictly validated, clamped, and rate-limited before merging
//   into `gpuServers/{serverId}.telemetry`, preserving admin-edited server metadata.
// - Only servers added on the page (gpuServers/{id} exists) take heartbeats; others get 404.

const crypto = require('crypto');

const MAX_TOKENS = 25;
const MAX_GPUS = 64;
const MAX_JOBS_PER_GPU = 32;
const SERVER_RATE_PER_MINUTE = 12;
const CLUSTER_RATE_PER_MINUTE = 120;

const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const validServerId = (id) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(String(id || ''));

function clamp(n, min, max){
  const x = Number(n);
  if (!Number.isFinite(x)) return min;
  return Math.min(max, Math.max(min, x));
}

function round1(n){ return Math.round(n * 10) / 10; }

function sanitizeJob(j){
  if (!j || typeof j !== 'object') return null;
  const user = String(j.user || '').trim().slice(0, 64);
  const container = String(j.container || '').trim().slice(0, 128);
  const uptime = String(j.uptime || '').trim().slice(0, 64);
  const pid = Number.isFinite(Number(j.pid)) ? Math.round(clamp(j.pid, 0, 4194304)) : 0;
  const memMb = Number.isFinite(Number(j.memMb)) ? Math.round(clamp(j.memMb, 0, 4 * 1024 * 1024)) : 0;
  if (!user && !container && !pid) return null;
  const out = { pid, user, container, memMb };
  if (uptime) out.uptime = uptime;
  return out;
}

function sanitizeGpu(g, fallbackIdx){
  if (!g || typeof g !== 'object') return null;
  const idx = Number.isInteger(g.index) && g.index >= 0 && g.index < MAX_GPUS ? g.index : fallbackIdx;
  const memTotalMb = Math.round(clamp(g.memTotalMb, 0, 4 * 1024 * 1024));
  const memUsedMb = Math.round(clamp(g.memUsedMb, 0, memTotalMb || 4 * 1024 * 1024));
  const rawJobs = Array.isArray(g.jobs) ? g.jobs.slice(0, MAX_JOBS_PER_GPU) : [];
  const jobs = rawJobs.map(sanitizeJob).filter(Boolean);
  const processes = Math.max(Math.round(clamp(g.processes, 0, 500)), jobs.length);
  const out = {
    index: idx,
    name: String(g.name || '').trim().slice(0, 80),
    utilPct: Math.round(clamp(g.utilPct, 0, 100)),
    memUsedMb,
    memTotalMb,
    tempC: Math.round(clamp(g.tempC, 0, 150)),
    processes,
  };
  if (jobs.length) out.jobs = jobs;
  if (Number.isFinite(Number(g.powerW)) && Number(g.powerW) >= 0) out.powerW = round1(clamp(g.powerW, 0, 2000));
  if (Number.isFinite(Number(g.powerLimitW)) && Number(g.powerLimitW) >= 0) out.powerLimitW = round1(clamp(g.powerLimitW, 0, 2000));
  return out;
}

function sanitizeHost(h){
  if (!h || typeof h !== 'object') return null;
  const out = {};
  if (Number.isFinite(Number(h.cpuLoad1))) out.cpuLoad1 = round1(clamp(h.cpuLoad1, 0, 10000));
  if (Number.isFinite(Number(h.cpuLoad5))) out.cpuLoad5 = round1(clamp(h.cpuLoad5, 0, 10000));
  if (Number.isFinite(Number(h.cpuCores))) out.cpuCores = Math.round(clamp(h.cpuCores, 0, 4096));
  if (Number.isFinite(Number(h.memUsedGb))) out.memUsedGb = round1(clamp(h.memUsedGb, 0, 65536));
  if (Number.isFinite(Number(h.memTotalGb))) out.memTotalGb = round1(clamp(h.memTotalGb, 0, 65536));
  if (Number.isFinite(Number(h.diskUsedPct))) out.diskUsedPct = Math.round(clamp(h.diskUsedPct, 0, 100));
  if (Number.isFinite(Number(h.uptimeSec))) out.uptimeSec = Math.round(clamp(h.uptimeSec, 0, 315360000));
  return Object.keys(out).length ? out : null;
}

function sanitizeHeartbeatPayload(body, now){
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Body must be a JSON object.' };
  }
  const serverId = String(body.serverId || '').trim().toLowerCase();
  const hostname = String(body.hostname || '').trim().slice(0, 160);
  if (serverId && !validServerId(serverId)) {
    return { ok: false, error: 'serverId must be lowercase letters, digits, and hyphens (e.g. bold-h100-01).' };
  }
  if (!serverId && !hostname) {
    return { ok: false, error: 'Provide serverId or hostname.' };
  }
  const agentStatus = body.agentStatus === 'error' ? 'error' : 'ok';
  const error = agentStatus === 'error' ? String(body.error || 'Reporter reported an error.').trim().slice(0, 300) : '';
  const rawGpus = Array.isArray(body.gpus) ? gpusSlice(body.gpus) : [];
  const gpus = rawGpus.map((g, i) => sanitizeGpu(g, i)).filter(Boolean);
  const host = sanitizeHost(body.host);
  const gpuModel = String(body.gpuModel || (gpus[0] && gpus[0].name) || '').trim().slice(0, 80);

  const telemetry = {
    reportedAt: now,
    source: 'agent',
    agentStatus,
    error,
    gpus,
  };
  if (host) telemetry.host = host;

  return { ok: true, serverId, hostname, gpuModel, telemetry };
}

function gpusSlice(arr){ return arr.slice(0, MAX_GPUS); }

function createGpuServers({ db, HttpsError, access, logger, now = () => Date.now() }){
  async function handleTokenAction(email, data){
    await access.requireAccess(email, 'gpu-servers', 'edit');
    const d = data || {};
    const action = String(d.action || '').trim();

    if (action === 'list') {
      const snap = await db.collection('gpuTokens').get();
      const tokens = snap.docs.map((doc) => {
        const x = doc.data();
        return {
          id: doc.id,
          label: x.label || '',
          serverId: x.serverId || '',
          prefix: x.prefix || '',
          createdBy: x.createdBy || '',
          createdAt: x.createdAt || 0,
          lastUsedAt: x.lastUsedAt || 0,
          revoked: !!x.revoked,
        };
      }).sort((a, b) => Number(a.revoked) - Number(b.revoked) || b.createdAt - a.createdAt);
      return { tokens };
    }

    if (action === 'create') {
      const label = String(d.label || '').trim().slice(0, 80);
      if (!label) throw new HttpsError('invalid-argument', 'Give the reporter key a label (e.g. UCL cluster or bold-h100-01).');
      const serverId = String(d.serverId || '').trim().toLowerCase();
      if (serverId && !validServerId(serverId)) {
        throw new HttpsError('invalid-argument', 'Server ID must use lowercase letters, digits, and hyphens.');
      }
      if (serverId && !(await db.collection('gpuServers').doc(serverId).get()).exists) {
        throw new HttpsError('not-found', 'No GPU server “' + serverId + '”: add it first.');
      }
      const existing = await db.collection('gpuTokens').where('revoked', '==', false).get();
      if (existing.size >= MAX_TOKENS) {
        throw new HttpsError('resource-exhausted', 'Maximum of ' + MAX_TOKENS + ' active reporter keys reached: revoke one first.');
      }
      const rawToken = 'bold_gpu_' + crypto.randomBytes(32).toString('base64url');
      const id = sha256(rawToken);
      const ts = now();
      const prefix = rawToken.slice(0, 16);
      await db.collection('gpuTokens').doc(id).set({
        label,
        serverId,
        prefix,
        createdBy: email,
        createdAt: ts,
        lastUsedAt: 0,
        revoked: false,
        minute: 0,
        count: 0,
      });
      return { token: rawToken, id, label, serverId, prefix, createdAt: ts };
    }

    if (action === 'revoke') {
      const id = String(d.id || '').trim();
      if (!/^[0-9a-f]{64}$/.test(id)) throw new HttpsError('invalid-argument', 'No such reporter key.');
      const ref = db.collection('gpuTokens').doc(id);
      const snap = await ref.get();
      if (!snap.exists) throw new HttpsError('not-found', 'No such reporter key.');
      await ref.update({ revoked: true, revokedBy: email, revokedAt: now() });
      return { ok: true };
    }

    throw new HttpsError('invalid-argument', 'Unknown action.');
  }

  // Resolve a hostname (FQDN or short name) to a registered gpuServers doc ID when serverId
  // isn't matched directly. Returns the doc ID only if unambiguous, else ''.
  async function resolveServerIdByHostname(hostname){
    const want = String(hostname || '').trim().toLowerCase();
    if (!want) return '';
    const wantShort = want.split('.')[0];
    const snap = await db.collection('gpuServers').get();
    const exact = [], short = [];
    snap.docs.forEach((doc) => {
      const h = String((doc.data() || {}).hostname || '').trim().toLowerCase();
      if (!h) return;
      if (h === want) exact.push(doc.id);
      else if (h.split('.')[0] === wantShort) short.push(doc.id);
    });
    if (exact.length === 1) return exact[0];
    if (!exact.length && short.length === 1) return short[0];
    return '';
  }

  async function handleDiscovery(req, res, tokenRef, ts){
    const rawCluster = String((req.query && req.query.cluster) || '').trim().toLowerCase();
    if (rawCluster && !/^[a-z0-9-]{1,60}$/.test(rawCluster)) {
      res.status(400).json({ error: 'Cluster ID must use lowercase letters, digits, and hyphens.' });
      return;
    }
    let authCheck;
    try {
      authCheck = await db.runTransaction(async (tx) => {
        const tokenSnap = await tx.get(tokenRef);
        if (!tokenSnap.exists || tokenSnap.data().revoked) return [401, { error: 'Invalid or revoked reporter key.' }];
        const tokenDoc = tokenSnap.data();
        const minute = Math.floor(ts / 60000);
        const limit = tokenDoc.serverId ? SERVER_RATE_PER_MINUTE : CLUSTER_RATE_PER_MINUTE;
        const count = tokenDoc.minute === minute ? (Number(tokenDoc.count || 0) + 1) : 1;
        if (count > limit) return [429, { error: 'Rate limit exceeded. Slow down the heartbeat interval.' }];
        tx.update(tokenRef, { lastUsedAt: ts, minute, count });
        return [200, { serverId: tokenDoc.serverId || '' }];
      });
    } catch (e) {
      if (logger && logger.error) logger.error('GPU discovery auth failed', e);
      res.status(500).json({ error: 'Could not read GPU servers.' });
      return;
    }
    if (authCheck[0] !== 200) {
      res.status(authCheck[0]).json(authCheck[1]);
      return;
    }
    const scopedId = authCheck[1].serverId;
    try {
      let docs = [];
      if (scopedId) {
        const snap = await db.collection('gpuServers').doc(scopedId).get();
        if (snap.exists) docs = [snap];
      } else {
        const snap = await db.collection('gpuServers').get();
        docs = snap.docs;
      }
      const servers = docs.map((doc) => {
        const d = doc.data() || {};
        return {
          id: doc.id,
          name: d.name || doc.id,
          hostname: d.hostname || '',
          cluster: d.cluster || '',
          tier: d.tier || '',
          sharedHomeGroup: d.sharedHomeGroup || '',
          expectedGpus: Number(d.expectedGpus || 0),
          maintenance: !!d.maintenance,
        };
      }).filter((s) => !rawCluster || String(s.cluster || '').toLowerCase() === rawCluster)
        .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
      res.status(200).json({ ok: true, cluster: rawCluster || '', servers });
    } catch (e) {
      if (logger && logger.error) logger.error('GPU discovery query failed', e);
      res.status(500).json({ error: 'Could not list GPU servers.' });
    }
  }

  async function handleHeartbeat(req, res){
    if (req.method !== 'POST' && req.method !== 'GET') {
      res.status(405).json({ error: 'Use POST (heartbeat) or GET (list targets).' });
      return;
    }
    const auth = String((req.headers && (req.headers.authorization || req.headers.Authorization)) || '');
    const m = /^Bearer\s+(\S+)$/i.exec(auth.trim());
    if (!m) {
      res.status(401).json({ error: 'Missing Authorization: Bearer <token> header.' });
      return;
    }
    const tokenRef = db.collection('gpuTokens').doc(sha256(m[1]));
    const ts = now();
    if (req.method === 'GET') {
      await handleDiscovery(req, res, tokenRef, ts);
      return;
    }

    const parsed = sanitizeHeartbeatPayload(req.body, ts);

    // Reject invalid/revoked tokens before doing any gpuServers lookups.
    let targetId = parsed.ok ? parsed.serverId : '';
    if (parsed.ok && parsed.hostname) {
      const preToken = await tokenRef.get();
      if (!preToken.exists || preToken.data().revoked) {
        res.status(401).json({ error: 'Invalid or revoked reporter key.' });
        return;
      }
      if (!targetId || !(await db.collection('gpuServers').doc(targetId).get()).exists) {
        const byHost = await resolveServerIdByHostname(parsed.hostname);
        if (byHost) targetId = byHost;
      }
    }

    // Key, rate limit and write in one transaction, so parallel heartbeats can't all read the
    // same count. Only servers added on gpu-servers.html take telemetry: an unknown id is refused
    // rather than making a document nobody sees.
    let outcome;
    try {
      outcome = await db.runTransaction(async (tx) => {
        const tokenSnap = await tx.get(tokenRef);
        if (!tokenSnap.exists || tokenSnap.data().revoked) return [401, { error: 'Invalid or revoked reporter key.' }];
        if (!parsed.ok) return [400, { error: parsed.error }];
        const tokenDoc = tokenSnap.data();
        const checkId = targetId || parsed.serverId;
        if (tokenDoc.serverId && checkId && tokenDoc.serverId !== checkId) {
          return [403, { error: 'This key is scoped to server “' + tokenDoc.serverId + '”, not “' + checkId + '”.' }];
        }
        const serverRef = checkId ? db.collection('gpuServers').doc(checkId) : null;
        const serverSnap = serverRef ? await tx.get(serverRef) : { exists: false };
        const minute = Math.floor(ts / 60000);
        const limit = tokenDoc.serverId ? SERVER_RATE_PER_MINUTE : CLUSTER_RATE_PER_MINUTE;
        const count = tokenDoc.minute === minute ? (Number(tokenDoc.count || 0) + 1) : 1;
        if (count > limit) return [429, { error: 'Rate limit exceeded. Slow down the heartbeat interval.' }];
        tx.update(tokenRef, { lastUsedAt: ts, minute, count });
        if (!serverSnap.exists) {
          const label = parsed.serverId || parsed.hostname;
          return [404, { error: 'No GPU server “' + label + '”: add it on the GPU servers page first, or pass its ID with --server-id.' }];
        }
        if (tokenDoc.serverId && tokenDoc.serverId !== serverSnap.id) {
          return [403, { error: 'This key is scoped to server “' + tokenDoc.serverId + '”, not “' + serverSnap.id + '”.' }];
        }
        const cur = serverSnap.data() || {};
        const patch = { telemetry: parsed.telemetry, updatedAt: ts };
        if (!cur.hostname && parsed.hostname) patch.hostname = parsed.hostname;
        tx.update(serverRef, patch);
        return [200, { ok: true, serverId: serverSnap.id, reportedAt: ts }];
      });
    } catch (e) {
      if (logger && logger.error) logger.error('GPU heartbeat failed', e);
      res.status(500).json({ error: 'Could not record the heartbeat.' });
      return;
    }
    if (outcome[0] !== 200) {
      res.status(outcome[0]).json(outcome[1]);
      return;
    }
    if (logger && logger.info) {
      logger.info('GPU heartbeat recorded', { serverId: outcome[1].serverId, gpus: parsed.telemetry.gpus.length, status: parsed.telemetry.agentStatus });
    }
    res.status(200).json(outcome[1]);
  }

  return { handleHeartbeat, handleTokenAction };
}

module.exports = {
  createGpuServers,
  sanitizeHeartbeatPayload,
  sanitizeGpu,
  sanitizeJob,
  sanitizeHost,
  validServerId,
  sha256,
};
