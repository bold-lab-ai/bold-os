#!/usr/bin/env node
// BOLD.OS local coding-agent telemetry reporter (zero dependencies, Node 20+).
// Reads local session metadata from Claude Code (~/.claude/projects) and Codex (~/.codex/sessions),
// aggregates daily token counts and human-turn minute timestamps per repository,
// hashes non-BOLD repo names locally for privacy, and POSTs metadata-only payloads to BOLD.OS.
//
// Usage:
//   node scripts/bold-work-reporter.mjs --token bold_work_... [--endpoint https://...] [--days 7] [--dry-run]

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const DEFAULT_ENDPOINT = 'https://europe-west2-bold-d7ff2.cloudfunctions.net/workTelemetryHeartbeat';
const DEFAULT_ORG = 'bold-lab-ai';
const DAY_MS = 86400000;

export function parseArgs(argv){
  const out = { endpoint: DEFAULT_ENDPOINT, token: process.env.BOLD_WORK_TOKEN || '', org: DEFAULT_ORG, days: 7, dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token' && argv[i + 1]) out.token = argv[++i];
    else if (a === '--endpoint' && argv[i + 1]) out.endpoint = argv[++i];
    else if (a === '--org' && argv[i + 1]) out.org = argv[++i];
    else if (a === '--days' && argv[i + 1]) out.days = Math.max(1, Math.min(30, Number(argv[++i]) || 7));
    else if (a === '--dry-run') out.dryRun = true;
  }
  return out;
}

export function normalizeRemoteToRepoKey(remoteUrl, org, salt){
  const raw = String(remoteUrl || '').trim();
  if (!raw) return 'unassigned';
  const m = /(?:github\.com[:/])([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/i.exec(raw);
  if (m && m[1].toLowerCase() === String(org || DEFAULT_ORG).toLowerCase()) {
    return (m[1] + '/' + m[2]).toLowerCase();
  }
  const hash = crypto.createHash('sha256').update(String(salt || 'bold') + '|' + raw.toLowerCase()).digest('hex').slice(0, 10);
  return 'ext:' + hash;
}

function getOrCreateSalt(){
  const dir = path.join(os.homedir(), '.bold-os');
  const file = path.join(dir, 'work-reporter-salt');
  try {
    if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8').trim();
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const salt = crypto.randomBytes(16).toString('hex');
    fs.writeFileSync(file, salt + '\n', { mode: 0o600 });
    return salt;
  } catch (e) {
    return crypto.createHash('sha256').update(os.hostname()).digest('hex').slice(0, 16);
  }
}

const remoteCache = new Map();
function repoKeyForCwd(cwd, org, salt){
  const dir = String(cwd || '').trim();
  if (!dir) return 'unassigned';
  if (remoteCache.has(dir)) return remoteCache.get(dir);
  let key = 'unassigned';
  try {
    if (fs.existsSync(dir)) {
      const url = execFileSync('git', ['-C', dir, 'remote', 'get-url', 'origin'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 1500 }).trim();
      key = normalizeRemoteToRepoKey(url, org, salt);
    }
  } catch (e) { /* not a git repo */ }
  remoteCache.set(dir, key);
  return key;
}

function walkJsonl(dir, out){
  if (!fs.existsSync(dir)) return;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
  for (const ent of entries) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walkJsonl(full, out);
    else if (ent.isFile() && ent.name.endsWith('.jsonl')) out.push(full);
  }
}

export function extractEventsFromLines(lines, tool, resolveRepo){
  const out = [];
  let lastCwd = '';
  let sessionModel = '';
  // First pass: find the primary model used in this session file so user turns share the same bucket.
  for (const line of lines) {
    if (!line || line[0] !== '{') continue;
    try {
      const o = JSON.parse(line);
      const m = (o.message && o.message.model) || (o.payload && o.payload.model) || o.model;
      if (m) { sessionModel = String(m); break; }
    } catch (e) {}
  }
  for (const line of lines) {
    if (!line || line[0] !== '{') continue;
    let obj;
    try { obj = JSON.parse(line); } catch (e) { continue; }
    if (obj.cwd) lastCwd = String(obj.cwd);
    if (obj.payload && obj.payload.cwd) lastCwd = String(obj.payload.cwd);

    const ts = Date.parse(obj.timestamp || (obj.payload && obj.payload.timestamp) || '');
    if (!Number.isFinite(ts)) continue;
    const d = new Date(ts);
    const day = d.toISOString().slice(0, 10);
    const minute = d.getUTCHours() * 60 + d.getUTCMinutes();

    if (tool === 'claude-code') {
      const isUser = obj.type === 'user' && !obj.isMeta;
      const usage = obj.message && obj.message.usage;
      const model = (obj.message && obj.message.model) || obj.model || sessionModel || 'claude';
      if (isUser || usage) {
        out.push({
          day, minute, tool, model: String(model), endpointHost: 'api.anthropic.com',
          repoKey: resolveRepo(lastCwd),
          isHumanTurn: isUser,
          tokens: usage ? {
            input: Number(usage.input_tokens) || 0,
            output: Number(usage.output_tokens) || 0,
            cacheRead: Number(usage.cache_read_input_tokens) || 0,
            cacheWrite: Number(usage.cache_creation_input_tokens) || 0,
            reasoning: 0
          } : null
        });
      }
    } else if (tool === 'codex') {
      const p = obj.payload || obj;
      const isUser = p.type === 'user_message' || obj.type === 'user_message' || (p.role === 'user');
      const usage = (p.info && p.info.last_token_usage) || p.usage || obj.usage;
      const model = p.model || obj.model || sessionModel || 'codex';
      if (isUser || usage) {
        out.push({
          day, minute, tool, model: String(model), endpointHost: 'api.openai.com',
          repoKey: resolveRepo(lastCwd),
          isHumanTurn: isUser,
          tokens: usage ? {
            input: Number(usage.input_tokens) || 0,
            output: Number(usage.output_tokens) || 0,
            cacheRead: Number(usage.cached_input_tokens) || 0,
            cacheWrite: 0,
            reasoning: Number(usage.reasoning_output_tokens) || 0
          } : null
        });
      }
    }
  }
  return out;
}

export function aggregateRecords(events, cutoffDay){
  const buckets = new Map();
  for (const ev of events) {
    if (cutoffDay && ev.day < cutoffDay) continue;
    const key = [ev.day, ev.tool, ev.model, ev.repoKey, ev.endpointHost].join('|');
    if (!buckets.has(key)) {
      buckets.set(key, {
        day: ev.day,
        tool: ev.tool,
        model: ev.model,
        repoKey: ev.repoKey,
        endpointHost: ev.endpointHost,
        tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0 },
        minutesSet: new Set()
      });
    }
    const b = buckets.get(key);
    if (ev.tokens) {
      b.tokens.input += Math.max(0, Math.round(ev.tokens.input || 0));
      b.tokens.output += Math.max(0, Math.round(ev.tokens.output || 0));
      b.tokens.cacheRead += Math.max(0, Math.round(ev.tokens.cacheRead || 0));
      b.tokens.cacheWrite += Math.max(0, Math.round(ev.tokens.cacheWrite || 0));
      b.tokens.reasoning += Math.max(0, Math.round(ev.tokens.reasoning || 0));
    }
    if (ev.isHumanTurn) b.minutesSet.add(ev.minute);
  }
  return Array.from(buckets.values()).map((b) => ({
    day: b.day,
    tool: b.tool,
    model: b.model,
    repoKey: b.repoKey,
    endpointHost: b.endpointHost,
    tokens: b.tokens,
    humanTurnMinutes: Array.from(b.minutesSet).sort((a, b2) => a - b2),
    autonomousMinutes: 0
  }));
}

async function main(){
  const args = parseArgs(process.argv.slice(2));
  if (!args.dryRun && !args.token) {
    console.error('Missing --token bold_work_... (create one on BOLD.OS -> Profile -> Workload, or pass --dry-run).');
    process.exit(1);
  }
  const salt = getOrCreateSalt();
  const cutoffMs = Date.now() - args.days * DAY_MS;
  const cutoffDay = new Date(cutoffMs).toISOString().slice(0, 10);
  const resolveRepo = (cwd) => repoKeyForCwd(cwd, args.org, salt);

  const sources = [
    { tool: 'claude-code', dir: path.join(os.homedir(), '.claude', 'projects') },
    { tool: 'codex', dir: path.join(os.homedir(), '.codex', 'sessions') }
  ];

  const allEvents = [];
  for (const src of sources) {
    const files = [];
    walkJsonl(src.dir, files);
    for (const file of files) {
      let stat;
      try { stat = fs.statSync(file); } catch (e) { continue; }
      if (stat.mtimeMs < cutoffMs - DAY_MS) continue;
      let text;
      try { text = fs.readFileSync(file, 'utf8'); } catch (e) { continue; }
      const evs = extractEventsFromLines(text.split('\n'), src.tool, resolveRepo);
      for (const e of evs) allEvents.push(e);
    }
  }

  const records = aggregateRecords(allEvents, cutoffDay);
  if (args.dryRun) {
    console.log(JSON.stringify({ cutoffDay, count: records.length, records }, null, 2));
    return;
  }
  if (!records.length) {
    console.log('No local coding-agent sessions found in the last ' + args.days + ' days.');
    return;
  }

  let sent = 0;
  for (let i = 0; i < records.length; i += 40) {
    const chunk = records.slice(i, i + 40);
    const res = await fetch(args.endpoint, {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + args.token,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ records: chunk })
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      console.error('Upload failed (' + res.status + '):', body.error || res.statusText);
      process.exit(1);
    }
    sent += chunk.length;
  }
  console.log('Synced ' + sent + ' daily telemetry record(s) to BOLD.OS.');
}

if (import.meta.url === 'file://' + process.argv[1]) {
  main().catch((err) => { console.error(err); process.exit(1); });
}
