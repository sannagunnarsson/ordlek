// Local load test. Starts load-server.ts (the real API) on a NEW temporary SQLite file and drives it over HTTP with
// simulated learners. It never reads .env and refuses any non-file database URL, so it cannot reach production.
//
//   node scripts/perf/load-test.ts [--levels 5,10,25,50,100,250,500,1000] [--duration 30] [--think 2000]
//                                  [--rtt 30] [--ai-latency 1500] [--out /tmp/load]
//
//   --levels      concurrent learners per stage (each stage reuses the first N prepared learners)
//   --duration    seconds per stage
//   --think       mean pause between a learner's actions, ms (uniform 0.5x–1.5x); 0 = no pause (stress)
//   --rtt         simulated database round trip, ms (Render Frankfurt → Turso Stockholm is roughly 25–35 ms)
//   --ai-latency  enables the MOCK AI provider with this latency, ms (no network, no cost); omit for AI off (production)
//
// A "concurrent learner" is a user actively clicking through the app with think time between actions: the same
// learner opens the day's words, answers them, does solo sentences, practises flashcards and looks at groups and stats.
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { assertLocalDb, pct } from './lib.ts';

const arg = (k: string, d: string) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const LEVELS = arg('levels', '5,10,25,50,100,250,500,1000').split(',').map(Number);
const DURATION = Number(arg('duration', '30')) * 1000;
const THINK = Number(arg('think', '2000'));
const RTT = arg('rtt', '30');
const AI = process.argv.includes('--ai-latency') ? arg('ai-latency', '1500') : '';
const out = arg('out', '');
const TIMEOUT = 30_000;

const work = join(tmpdir(), `ordlek-load-${process.pid}`);
mkdirSync(work, { recursive: true });
const dbFile = join(work, 'load.db');
const statsFile = join(work, 'stats.json');
const url = `file:${dbFile}`;
assertLocalDb(url);

// --- server ------------------------------------------------------------------------------------------------------------
// Minimal environment: nothing from the parent's environment or .env that could point at a remote database.
const env: Record<string, string> = {
  PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', NODE_ENV: 'development',
  DATABASE_PROVIDER: 'local', DATABASE_URL: url, PORT: '0', PERF_RTT_MS: RTT, PERF_STATS_FILE: statsFile,
  AI_PROVIDER: 'none', TRUST_PROXY: '1', NODE_OPTIONS: '--max-old-space-size=512',
};
if (AI) env.MOCK_AI_LATENCY_MS = AI;
const server = spawn(process.execPath, [resolve(import.meta.dirname, 'load-server.ts')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
const serverLog: string[] = [];
server.stderr.on('data', (d) => serverLog.push(String(d)));
const port: number = await new Promise((res, rej) => {
  server.stdout.on('data', (d) => { const m = /LISTENING (\d+)/.exec(String(d)); if (m) res(Number(m[1])); });
  server.once('exit', (code) => rej(new Error(`server exited (${code}): ${serverLog.join('').slice(-2000)}`)));
});
const base = `http://localhost:${port}`;
const stop = () => { try { server.kill('SIGTERM'); } catch { /* already gone */ } };
process.on('exit', stop);
console.error(`server pid ${server.pid} on ${base} · db ${dbFile} · rtt ${RTT} ms · AI ${AI ? `mock ${AI} ms` : 'off'}`);

// --- metrics -----------------------------------------------------------------------------------------------------------
interface Sample { name: string; ms: number; status: number; bytes: number }
let samples: Sample[] = [];
const errorNotes = new Map<string, number>();

class Learner {
  cookie = '';
  ip: string;
  lang: string;
  level: string;
  state = 0;
  sessionId = '';
  sessionItems = 0;
  sessionAt = 0;
  wordId = '';
  constructor(i: number, lang: string, level: string) {
    this.ip = `10.${(i >> 16) & 255}.${(i >> 8) & 255}.${(i & 255) + 1}`;
    this.lang = lang;
    this.level = level;
  }
  async req(name: string, method: string, path: string, body?: unknown, record = true) {
    const t0 = performance.now();
    let status = 0;
    let bytes = 0;
    let encoding = '';
    let data: any = null; // eslint-disable-line @typescript-eslint/no-explicit-any
    try {
      const res = await fetch(base + path, {
        method,
        headers: { 'content-type': 'application/json', cookie: this.cookie, origin: base, 'x-forwarded-for': this.ip },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT),
      });
      status = res.status;
      const set = res.headers.getSetCookie?.() ?? [];
      if (set.length) this.cookie = set[0].split(';')[0];
      const text = await res.text();
      bytes = Number(res.headers.get('content-length') ?? text.length);
      encoding = res.headers.get('content-encoding') ?? '';
      try { data = JSON.parse(text); } catch { data = null; }
    } catch (e) {
      status = 0; // network error or timeout
      errorNotes.set(`${name}: ${(e as Error).message}`, (errorNotes.get(`${name}: ${(e as Error).message}`) ?? 0) + 1);
    }
    if (status >= 500) errorNotes.set(`${name}: ${status} ${JSON.stringify(data).slice(0, 120)}`, (errorNotes.get(`${name}: ${status} ${JSON.stringify(data).slice(0, 120)}`) ?? 0) + 1);
    if (record) samples.push({ name, ms: performance.now() - t0, status, bytes });
    void encoding;
    return { status, data };
  }
  get = (n: string, p: string) => this.req(n, 'GET', p);
  post = (n: string, p: string, b: unknown = {}) => this.req(n, 'POST', p, b);

  /** One user action (a screen or a button), in the order a learner would go through the app. */
  async act() {
    const L = this.lang;
    const s = this.state++;
    if (s === 0) return this.get('GET /api/me', '/api/me');
    if (s === 1) {
      const r = await this.get('GET /api/today', `/api/today?lang=${L}`);
      this.wordId = r.data?.words?.[0]?.word?.id ?? '';
      return r;
    }
    if (s >= 2 && s <= 4) {
      const slot = s - 2;
      const r = await this.post('POST today word answer', `/api/today/words/${slot}/answer`, { answer: 'guess', lang: L });
      if (r.data?.method === 'needs_self') await this.post('POST today word self', `/api/today/words/${slot}/self`, { correct: slot !== 1, lang: L });
      return r;
    }
    if (s === 5) return this.get('GET /api/matches/today', '/api/matches/today');
    if (s === 6 || s === 8) {
      const solo = await this.get('GET /api/solo', `/api/solo?lang=${L}`);
      const ch = solo.data?.challenges?.find((c: { done: boolean }) => !c.done);
      if (ch) {
        const r = await this.post('POST solo answer', `/api/solo/${encodeURIComponent(ch.id)}`, { answer: 'an answer', lang: L });
        if (r.data?.method === 'needs_self' || r.data?.needsSelf) await this.post('POST solo self', `/api/solo/${encodeURIComponent(ch.id)}/self`, { correct: true });
      }
      return solo;
    }
    // After the day's tasks: browse and practise, in a cycle.
    switch ((s - 9) % 8) {
      case 0: return this.get('GET /api/stats', '/api/stats');
      case 1: return this.get('GET /api/practice/overview', `/api/practice/overview?lang=${L}`);
      case 2: {
        const r = await this.post('POST practice session', '/api/practice/sessions', { lang: L, mode: 'flashcards', source: 'level', size: 10 });
        this.sessionId = r.data?.id ?? '';
        this.sessionItems = r.data?.items?.length ?? 0;
        this.sessionAt = 0;
        return r;
      }
      case 3: case 4:
        if (this.sessionId && this.sessionAt < this.sessionItems) {
          return this.post('POST practice answer', `/api/practice/sessions/${this.sessionId}/answer`, { item: this.sessionAt++, grade: 3 });
        }
        return this.get('GET /api/me', '/api/me');
      case 5:
        if (this.sessionId) { const id = this.sessionId; this.sessionId = ''; return this.post('POST practice finish', `/api/practice/sessions/${id}/finish`, {}); }
        return this.get('GET /api/practice/stats', '/api/practice/stats');
      case 6: return this.get('GET /api/groups', '/api/groups');
      default:
        return this.wordId
          ? this.get('GET /api/lexicon/:id', `/api/lexicon/${encodeURIComponent(this.wordId)}`)
          : this.get('GET /api/dictionary', `/api/dictionary?lang=${L}`);
    }
  }
}

// --- prepare learners (registration is measured separately: password hashing dominates it) -----------------------------
const LANGS: [string, string][] = [['fr', 'A1'], ['zh', 'HSK1'], ['ja', 'N5'], ['sv', 'A1'], ['es', 'A2'], ['it', 'A1']];
const N = Math.max(...LEVELS);
const learners: Learner[] = [];
const prepStart = performance.now();
async function prepare(i: number) {
  const [lang, level] = LANGS[i % LANGS.length];
  const l = new Learner(i, lang, level);
  const name = `load_${i}`;
  const r = await l.post('POST /api/auth/register', '/api/auth/register', { username: name, email: `${name}@example.test`, password: 'correct horse battery staple', timezone: 'Europe/Stockholm' });
  if (r.status !== 200) throw new Error(`register ${name}: ${r.status} ${JSON.stringify(r.data)}`);
  await l.req('PUT language', 'PUT', `/api/me/languages/${lang}`, { level });
  learners[i] = l;
}
for (let i = 0; i < N; i += 16) await Promise.all(Array.from({ length: Math.min(16, N - i) }, (_, k) => prepare(i + k)));
// groups of 6, so the multiplayer endpoints have real pairings to work on
for (let g = 0; g + 6 <= N; g += 6) {
  const grp = (await learners[g].post('POST /api/groups', '/api/groups', { name: `Load ${g}` })).data;
  for (let k = 1; k < 6; k++) await learners[g + k].post('POST /api/groups/join', '/api/groups/join', { code: grp?.inviteCode });
}
const prep = summarize(samples);
console.error(`prepared ${N} learners in ${Math.round((performance.now() - prepStart) / 1000)} s · registration p95 ${Math.round(prep.byName['POST /api/auth/register']?.p95 ?? 0)} ms`);

// --- server process CPU and memory, from ps (cumulative CPU time and RSS) ------------------------------------------------
function proc() {
  const [time, rss] = execFileSync('ps', ['-o', 'time=,rss=', '-p', String(server.pid)]).toString().trim().split(/\s+/);
  const p = time.split(':').map(Number); // [[hh:]mm:]ss.cc
  const sec = p.reduce((a, x) => a * 60 + x, 0);
  return { cpuSec: sec, rssMb: Number(rss) / 1024 };
}
async function serverStats() {
  if (existsSync(statsFile)) rmSync(statsFile);
  server.kill('SIGUSR2');
  for (let i = 0; i < 50 && !existsSync(statsFile); i++) await new Promise((r) => setTimeout(r, 20));
  await new Promise((r) => setTimeout(r, 20));
  return existsSync(statsFile) ? JSON.parse(readFileSync(statsFile, 'utf8')) : null;
}

function summarize(xs: Sample[]) {
  const ms = xs.map((x) => x.ms);
  const failed = xs.filter((x) => x.status === 0 || x.status >= 500).length;
  const client = xs.filter((x) => x.status >= 400 && x.status < 500);
  const codes: Record<string, number> = {};
  for (const x of client) codes[x.status] = (codes[x.status] ?? 0) + 1;
  const names = [...new Set(xs.map((x) => x.name))];
  const byName = Object.fromEntries(names.map((n) => {
    const v = xs.filter((x) => x.name === n).map((x) => x.ms);
    const b = xs.filter((x) => x.name === n).map((x) => x.bytes);
    return [n, { n: v.length, p50: pct(v, 50), p95: pct(v, 95), max: Math.max(...v), avgBytes: Math.round(b.reduce((a, x) => a + x, 0) / Math.max(1, b.length)) }];
  }));
  const totalBytes = xs.reduce((a, x) => a + x.bytes, 0);
  return { requests: xs.length, totalBytes, p50: pct(ms, 50), p95: pct(ms, 95), p99: pct(ms, 99), max: ms.length ? Math.max(...ms) : 0, failed, errorRate: xs.length ? failed / xs.length : 0, clientErrors: codes, byName };
}

// --- stages ------------------------------------------------------------------------------------------------------------
const rand = () => (THINK > 0 ? THINK * (0.5 + Math.random()) : 0);
const results = [];
await serverStats(); // reset counters after preparation
for (const level of LEVELS) {
  samples = [];
  const p0 = proc();
  let peakRss = p0.rssMb;
  let peakCpu = 0;
  let last = p0;
  let lastT = performance.now();
  const sampler = setInterval(() => {
    try {
      const p = proc();
      const t = performance.now();
      peakCpu = Math.max(peakCpu, ((p.cpuSec - last.cpuSec) / ((t - lastT) / 1000)) * 100);
      peakRss = Math.max(peakRss, p.rssMb);
      last = p; lastT = t;
    } catch { /* process gone */ }
  }, 1000);
  const t0 = performance.now();
  const end = t0 + DURATION;
  await Promise.all(learners.slice(0, level).map(async (l) => {
    await new Promise((r) => setTimeout(r, Math.random() * (THINK || 50))); // spread the start
    while (performance.now() < end) {
      await l.act();
      const pause = rand();
      if (pause) await new Promise((r) => setTimeout(r, pause));
    }
  }));
  clearInterval(sampler);
  const wall = (performance.now() - t0) / 1000;
  const p1 = proc();
  const st = await serverStats();
  const s = summarize(samples);
  const cpuSec = p1.cpuSec - p0.cpuSec;
  const r = {
    concurrent: level, ...s, rps: s.requests / wall,
    cpuAvgPct: (cpuSec / wall) * 100, cpuPeakPct: peakCpu, cpuMsPerRequest: s.requests ? (cpuSec * 1000) / s.requests : 0,
    rssPeakMb: Math.max(peakRss, p1.rssMb), server: st,
  };
  results.push(r);
  console.error(`${String(level).padStart(5)} learners · ${r.requests} req · ${r.rps.toFixed(1)} req/s · p50 ${Math.round(r.p50)} ms · p95 ${Math.round(r.p95)} ms · p99 ${Math.round(r.p99)} ms · errors ${(r.errorRate * 100).toFixed(2)}% · 4xx ${JSON.stringify(r.clientErrors)} · CPU avg ${r.cpuAvgPct.toFixed(0)}% peak ${r.cpuPeakPct.toFixed(0)}% · ${r.cpuMsPerRequest.toFixed(2)} CPU-ms/req · RSS ${Math.round(r.rssPeakMb)} MB · loop p99 ${st ? st.eventLoopP99Ms.toFixed(0) : '?'} ms${st ? ` · write lock wait p95 ${Math.round(st.writeLock.waitP95Ms)} ms max ${Math.round(st.writeLock.waitMaxMs)} ms` : ''}${st?.ai.calls ? ` · AI calls ${st.ai.calls}` : ''}`);
  if (process.env.LOCK_DEBUG && st) console.error(JSON.stringify(st.writeLock.top, null, 1));
  if (errorNotes.size) console.error('  failures:', [...errorNotes].slice(0, 8));
  if (errorNotes.size) console.error('  server log tail:', serverLog.join('').split('\n').filter(Boolean).slice(-6).join('\n'));
  errorNotes.clear();
  if (r.errorRate > 0.2) { console.error('error rate above 20%: stopping here'); break; }
}

// --- report ------------------------------------------------------------------------------------------------------------
const config = { levels: LEVELS, durationSec: DURATION / 1000, thinkMs: THINK, rttMs: Number(RTT), aiLatencyMs: AI ? Number(AI) : null, node: process.version, host: `${process.platform}/${process.arch}` };
const md = [
  `Config: ${JSON.stringify(config)}`,
  '',
  '| Concurrent learners | Requests | Req/s | P50 | P95 | P99 | Error rate | 4xx | CPU avg / peak | CPU-ms per request | Peak RSS | Event-loop p99 |',
  '|---|---|---|---|---|---|---|---|---|---|---|---|',
  ...results.map((r) => `| ${r.concurrent} | ${r.requests} | ${r.rps.toFixed(1)} | ${Math.round(r.p50)} ms | ${Math.round(r.p95)} ms | ${Math.round(r.p99)} ms | ${(r.errorRate * 100).toFixed(2)}% | ${Object.entries(r.clientErrors).map(([k, v]) => `${k}×${v}`).join(' ') || '0'} | ${r.cpuAvgPct.toFixed(0)}% / ${r.cpuPeakPct.toFixed(0)}% | ${r.cpuMsPerRequest.toFixed(2)} | ${Math.round(r.rssPeakMb)} MB | ${r.server ? r.server.eventLoopP99Ms.toFixed(0) : '?'} ms |`),
  '',
  `Registration (password hashing, ${prep.byName['POST /api/auth/register']?.n} learners, 16 at a time): p50 ${Math.round(prep.byName['POST /api/auth/register']?.p50 ?? 0)} ms, p95 ${Math.round(prep.byName['POST /api/auth/register']?.p95 ?? 0)} ms`,
].join('\n');
console.log(md);
if (out) {
  writeFileSync(`${out}.json`, JSON.stringify({ config, prepare: prep, results }, null, 2));
  writeFileSync(`${out}.md`, md + '\n');
}
stop();
rmSync(work, { recursive: true, force: true });
process.exit(0);
