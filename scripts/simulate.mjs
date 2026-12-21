// Simulated end-to-end test of the Outbound Lead Qualifier, run by the local n8n itself.
//
// For each scenario this builds a "TEST harness" copy of workflows/outbound_lead_qualifier.json in
// which every outside service is replaced by a mock that this script runs on 127.0.0.1:
//   - Form Trigger -> Test Start (manual) -> Fetch Test Lead (GET /lead) -> "On form submission"
//     (Code: the scenario's lead, in the same shape as the Form Trigger's output)
//   - Vapi: "vapi" posts to /call and "Get Call Details" reads /call/<id>. The mock plays a script
//     of call states per scenario. No phone call is made.
//   - Google Sheets: each log node posts its row (the same column expressions) to /sheet/<node>.
//     Nothing is written to the real sheet.
//   - Wait (60 s) and Polling (10 s) wait 1 s instead.
// Everything else is the real workflow. All harnesses run in one `n8n execute-batch` (starting
// n8n takes about 2 minutes here, so they share one start). They are never activated, carry no
// credentials, can only reach 127.0.0.1, and are deleted afterwards (unless --keep).
//
// Usage: node scripts/simulate.mjs [--env <.env with N8N_URL and N8N_API_KEY>] [--workflow <file>] [--only a,b] [--verbose] [--keep]
//   --env       default: .env in the project root. N8N_URL must be a local n8n (localhost / 127.0.0.1).
//   --workflow  the workflow to test. Default: workflows/outbound_lead_qualifier.json (the public file,
//               with placeholders). Pass dist/outbound_lead_qualifier.json to test the build with your IDs.
//   --only      run only these scenarios (comma-separated keys, see SCENARIOS below)
//   --verbose   print the path, the body sent to Vapi and the row logged, for every scenario
//   --keep      keep the harness workflows (and their executions) in n8n for inspection

import { readFileSync, existsSync, rmSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const HARNESS_PREFIX = 'TEST harness: Outbound Lead Qualifier';
const BATCH_TIMEOUT_MS = 8 * 60_000;

const args = process.argv.slice(2);
const flag = (name) => { const i = args.indexOf(name); return i === -1 ? undefined : args[i + 1]; };
const verbose = args.includes('--verbose');
const keep = args.includes('--keep');
const only = flag('--only')?.split(',').map((s) => s.trim()).filter(Boolean);
const WORKFLOW = resolve(flag('--workflow') ?? join(ROOT, 'workflows', 'outbound_lead_qualifier.json'));

function fail(msg) {
  console.error(msg);
  process.exit(1);
}

if (!existsSync(WORKFLOW)) fail(`Workflow not found: ${WORKFLOW}`);
const wf = JSON.parse(readFileSync(WORKFLOW, 'utf8'));

const envPath = flag('--env') ?? join(ROOT, '.env');
if (existsSync(envPath)) process.loadEnvFile(envPath);
const N8N_URL = (process.env.N8N_URL ?? '').replace(/\/+$/, '');
const N8N_API_KEY = process.env.N8N_API_KEY ?? '';
if (!N8N_URL || !N8N_API_KEY) fail(`Set N8N_URL and N8N_API_KEY for the local n8n in ${envPath}, or pass --env <file>.`);
if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(N8N_URL)) fail(`N8N_URL is ${N8N_URL}. This test only runs on a local n8n.`);

const RUNTIME = join(process.env.LOCALAPPDATA ?? '', 'n8n-runtime');
const NODE = join(RUNTIME, 'node', 'node.exe');
const N8N = join(RUNTIME, 'app', 'node_modules', 'n8n', 'bin', 'n8n');
if (!existsSync(NODE) || !existsSync(N8N)) fail(`n8n runtime not found in ${RUNTIME}.`);

async function api(method, path, body) {
  const res = await fetch(`${N8N_URL}/api/v1${path}`, {
    method,
    headers: { 'X-N8N-API-KEY': N8N_API_KEY, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${text.slice(0, 1000)}`);
  return text ? JSON.parse(text) : {};
}

// ---------------------------------------------------------------- scenarios

// Structured-output ID per sheet column, read from Log Complete: placeholders in the public file,
// your real IDs in dist/. The mock call returns its answers under these IDs.
const SO = Object.fromEntries(Object.entries(wf.nodes.find((n) => n.name === 'Log Complete')?.parameters.columns?.value ?? {})
  .map(([col, expr]) => [col, String(expr).match(/structuredOutputs\?\.\['([^']+)'\]/)?.[1]])
  .filter(([, id]) => id));
const ANSWERS = {
  'Service Interest': 'AI receptionist',
  Motivation: 'Missing calls after hours',
  Urgency: 'Within 2 weeks',
  'Past Experience': 'Tried an answering service',
  Budget: '$300 a month',
  'Intent?': true,
};
for (const col of Object.keys(ANSWERS)) if (!SO[col]) fail(`Log Complete does not read a structured output for "${col}".`);
const NA = Object.fromEntries(Object.keys(SO).map((col) => [col, 'N/A']));
const lead = (phone, extra = {}) => ({
  Name: 'Maria Santos',
  'Phone Number': phone,
  Email: 'maria.santos@example.com',
  'Company Name': 'Santos Dental Clinic',
  Role: 'Owner',
  Request: 'Wants an AI receptionist for after-hours calls',
  'Company Size': '2-10',
  ...extra,
});
const ended = (endedReason, answers) => ({ status: 'ended', endedReason, answers });

// calls: the call states GET /call/<id> returns, one per poll (the last one repeats).
// answers: structured outputs in the ended call (omitted = the call has no artifact at all).
const SCENARIOS = [
  { key: 'completed', what: 'Lead answers; call ends normally after 3 more polls',
    lead: lead('+63 917 555 0101'),
    calls: [{ status: 'queued' }, { status: 'ringing' }, { status: 'in-progress' }, ended('customer-ended-call', ANSWERS)],
    expect: { log: 'Log Complete', status: 'Complete', answers: ANSWERS, number: '+639175550101', polls: 4 } },
  { key: 'special-characters', what: 'Quotes, a line break, a backslash and an emoji in the form (fix 1)',
    lead: lead('+63 917 555 0102', { Name: 'Ana "AJ" O\'Neil', 'Company Name': 'Reyes & Sons\nConstruction', Request: 'Needs "24/7" cover, see C:\\Clinic\\notes 🎉' }),
    calls: [ended('assistant-ended-call', ANSWERS)],
    expect: { log: 'Log Complete', status: 'Complete', answers: ANSWERS, number: '+639175550102', polls: 1 } },
  { key: 'missing-outputs', what: 'Only 2 of 6 answers captured, one of them false (fix 2)',
    lead: lead('+63 917 555 0103'),
    calls: [ended('assistant-said-end-call-phrase', { Budget: '$500 a month', 'Intent?': false })],
    expect: { log: 'Log Complete', status: 'Complete', answers: { ...NA, Budget: '$500 a month', 'Intent?': false }, number: '+639175550103', polls: 1 } },
  { key: 'voicemail', what: 'Call goes to voicemail (fix 7: renamed node)',
    lead: lead('+63 917 555 0104'),
    calls: [{ status: 'ringing' }, ended('voicemail')],
    expect: { log: 'Log Voicemail', status: 'Call Back', answers: NA, number: '+639175550104', polls: 2 } },
  { key: 'no-answer', what: 'Lead does not pick up',
    lead: lead('+63 917 555 0105'),
    calls: [{ status: 'ringing' }, ended('customer-did-not-answer')],
    expect: { log: 'Log Call Failed', status: 'Call Failed: customer-did-not-answer', answers: NA, number: '+639175550105', polls: 2 } },
  { key: 'busy', what: 'Line is busy',
    lead: lead('+63 917 555 0106'),
    calls: [ended('customer-busy')],
    expect: { log: 'Log Call Failed', status: 'Call Failed: customer-busy', answers: NA, number: '+639175550106', polls: 1 } },
  { key: 'provider-error', what: 'Vapi pipeline error mid-call',
    lead: lead('+63 917 555 0107'),
    calls: [{ status: 'in-progress' }, ended('pipeline-error-openai-llm-failed')],
    expect: { log: 'Log Call Failed', status: 'Call Failed: pipeline-error-openai-llm-failed', answers: NA, number: '+639175550107', polls: 2 } },
  { key: 'silence-timeout', what: 'Lead goes silent, no answers, no artifact (fix 4)',
    lead: lead('+63 917 555 0108'),
    calls: [{ status: 'in-progress' }, ended('silence-timed-out')],
    expect: { log: 'Log Complete', status: 'Ended: silence-timed-out', answers: NA, number: '+639175550108', polls: 2 } },
  { key: 'failed-to-connect', what: 'Carrier cannot connect the call (fix 4)',
    lead: lead('+63 917 555 0109'),
    calls: [ended('twilio-failed-to-connect-call')],
    expect: { log: 'Log Complete', status: 'Ended: twilio-failed-to-connect-call', answers: NA, number: '+639175550109', polls: 1 } },
  { key: 'max-duration', what: 'Call hits the max duration; answers are kept (fix 4)',
    lead: lead('+63 917 555 0110'),
    calls: [{ status: 'in-progress' }, ended('exceeded-max-duration', ANSWERS)],
    expect: { log: 'Log Complete', status: 'Ended: exceeded-max-duration', answers: ANSWERS, number: '+639175550110', polls: 2 } },
  { key: 'never-ends', what: 'Call never ends: polling stops at the 20-minute cap (fix 3)',
    lead: lead('+63 917 555 0111'),
    calls: [{ status: 'in-progress' }],
    createdAgoMs: 20 * 60_000 - 3_000, // the call "started" 19 min 57 s before it was placed
    expect: { log: 'Log Timed Out', status: 'Timed out (last status: in-progress)', answers: NA, number: '+639175550111', timeout: true } },
  { key: 'local-number', what: 'Local number 0917 ... is called as +63 917 ... (fix 6)',
    lead: lead('0917 555 0112'),
    calls: [ended('customer-ended-call', ANSWERS)],
    expect: { log: 'Log Complete', status: 'Complete', answers: ANSWERS, number: '+639175550112', polls: 1 } },
  { key: 'bad-phone', what: 'Unusable number: logged as typed, no call placed (fix 5)',
    lead: lead('12345'),
    calls: [],
    expect: { log: 'Log Incorrect Phone', status: 'Incorrect Phone #', noCall: true } },
];

// ---------------------------------------------------------------- mock (Vapi + Google Sheets)
// Every harness talks to /s/<scenario key>/..., so all scenarios can run at the same time.

const state = new Map();
const strayRequests = [];
for (const s of SCENARIOS) {
  state.set(s.key, { callId: `sim-${s.key}-${Date.now()}`, createdAt: null, gets: 0, leadServed: 0,
    callBodyRaw: null, callBody: null, rows: [], unexpected: [] });
}
function structuredOutputs(answers) {
  return Object.fromEntries(Object.entries(answers).map(([col, result]) => [SO[col], { name: col, result }]));
}
const server = createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const body = Buffer.concat(chunks).toString('utf8');
    const send = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
    const route = new URL(req.url, 'http://mock').pathname.match(/^\/s\/([^/]+)(\/.*)$/);
    const s = route && SCENARIOS.find((x) => x.key === route[1]);
    if (!s) {
      strayRequests.push(`${req.method} ${req.url}`);
      return send(404, { message: 'unknown scenario' });
    }
    const st = state.get(s.key);
    const path = route[2];

    if (req.method === 'GET' && path === '/lead') {
      st.leadServed++;
      return send(200, s.lead);
    }
    if (req.method === 'POST' && path === '/call') {
      st.callBodyRaw = body;
      try { st.callBody = JSON.parse(body); } catch { st.callBody = null; }
      st.createdAt = new Date(Date.now() - (s.createdAgoMs ?? 0)).toISOString();
      return send(201, { results: [{ id: st.callId, status: 'queued', createdAt: st.createdAt }], errors: [] });
    }
    const call = path.match(/^\/call\/(.+)$/);
    if (req.method === 'GET' && call) {
      if (decodeURIComponent(call[1]) !== st.callId) {
        st.unexpected.push(`GET ${path} (unknown call id)`);
        return send(404, { message: 'Call not found' });
      }
      const c = s.calls[Math.min(st.gets, s.calls.length - 1)];
      st.gets++;
      return send(200, {
        id: st.callId, type: 'outboundPhoneCall', status: c.status, createdAt: st.createdAt,
        ...(c.endedReason ? { endedReason: c.endedReason } : {}),
        ...(c.answers ? { artifact: { structuredOutputs: structuredOutputs(c.answers) } } : {}),
      });
    }
    const sheet = path.match(/^\/sheet\/(.+)$/);
    if (req.method === 'POST' && sheet) {
      let row = null;
      try { row = JSON.parse(body); } catch { /* recorded as null */ }
      st.rows.push({ node: decodeURIComponent(sheet[1]), row });
      return send(200, { ok: true });
    }
    st.unexpected.push(`${req.method} ${path}`);
    return send(404, { message: 'unexpected request' });
  });
});

// ---------------------------------------------------------------- harness

function makeHarness(wf, s, base) {
  const trigger = wf.nodes.find((n) => n.type === 'n8n-nodes-base.formTrigger');
  if (!trigger || trigger.name !== 'On form submission') fail('No "On form submission" Form Trigger in the workflow.');
  const [x, y] = trigger.position;
  const nodes = [];
  for (const n of wf.nodes) {
    if (n === trigger || n.type === 'n8n-nodes-base.stickyNote') continue;
    const c = structuredClone(n);
    delete c.credentials;
    if (c.type === 'n8n-nodes-base.httpRequest') {
      const p = c.parameters;
      if (!String(p.url).includes('https://api.vapi.ai/call')) fail(`Unexpected URL in "${c.name}": ${p.url}`);
      p.url = p.url.replace('https://api.vapi.ai', base);
      delete p.authentication;
      delete p.genericAuthType;
    } else if (c.type === 'n8n-nodes-base.googleSheets') {
      // Same name, position and column expressions; the row goes to the mock instead of the sheet.
      nodes.push({
        id: c.id, name: c.name, type: 'n8n-nodes-base.httpRequest', typeVersion: 4.3, position: c.position,
        parameters: {
          method: 'POST', url: `${base}/sheet/${encodeURIComponent(c.name)}`, sendBody: true,
          contentType: 'json', specifyBody: 'keypair',
          bodyParameters: { parameters: Object.entries(c.parameters.columns.value).map(([name, value]) => ({ name, value })) },
          options: {},
        },
      });
      continue;
    } else if (c.type === 'n8n-nodes-base.wait') {
      c.parameters.amount = 1;
    }
    nodes.push(c);
  }
  nodes.push(
    { id: randomUUID(), name: 'Test Start', type: 'n8n-nodes-base.manualTrigger', typeVersion: 1, position: [x - 500, y], parameters: {} },
    { id: randomUUID(), name: 'Fetch Test Lead', type: 'n8n-nodes-base.httpRequest', typeVersion: 4.3, position: [x - 250, y],
      parameters: { url: `${base}/lead`, options: {} } },
    { id: trigger.id, name: trigger.name, type: 'n8n-nodes-base.code', typeVersion: 2, position: [x, y],
      parameters: { jsCode: '// TEST: the lead served by the mock, in the same shape as the Form Trigger output\nreturn [{ json: $input.first().json }];' } },
  );
  const connections = structuredClone(wf.connections);
  connections['Test Start'] = { main: [[{ node: 'Fetch Test Lead', type: 'main', index: 0 }]] };
  connections['Fetch Test Lead'] = { main: [[{ node: trigger.name, type: 'main', index: 0 }]] };

  // Safety: nothing in the harness may reach a real service.
  if (JSON.stringify(nodes).includes('api.vapi.ai')) fail('Harness still points at api.vapi.ai.');
  if (nodes.some((n) => n.credentials)) fail('Harness still has credentials.');
  if (nodes.some((n) => /googleSheets|formTrigger|webhook/i.test(n.type))) fail('Harness still has a Sheets, form or webhook node.');
  for (const n of nodes.filter((n) => n.type === 'n8n-nodes-base.httpRequest')) {
    if (!String(n.parameters.url).replace(/^=/, '').startsWith(base + '/')) fail(`"${n.name}" does not point at the mock.`);
  }
  const settings = { executionOrder: 'v1', ...(wf.settings?.timezone ? { timezone: wf.settings.timezone } : {}) };
  return { name: `${HARNESS_PREFIX} / ${s.key} (do not activate)`, nodes, connections, settings };
}

async function listHarnesses() {
  const list = await api('GET', '/workflows?limit=250');
  return (list.data ?? []).filter((w) => w.name.startsWith(HARNESS_PREFIX));
}

// ---------------------------------------------------------------- run + check

function runBatch(ids, outputFile) {
  return new Promise((resolve) => {
    // Separate task-broker port: the running n8n server already uses 5679.
    const env = { ...process.env, N8N_RUNNERS_BROKER_PORT: '5690', PATH: `${join(RUNTIME, 'node')};${process.env.PATH}` };
    delete env.N8N_API_KEY;
    delete env.N8N_URL;
    const child = spawn(NODE, [N8N, 'execute-batch', `--ids=${ids.join(',')}`, `--concurrency=${ids.length}`, '--retries=0', `--output=${outputFile}`],
      { env, windowsHide: true });
    let out = '', timedOut = false;
    child.stdout.setEncoding('utf8').on('data', (d) => (out += d));
    child.stderr.setEncoding('utf8').on('data', (d) => (out += d));
    const timer = setTimeout(() => {
      timedOut = true;
      spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F']); // only the n8n process this script started
    }, BATCH_TIMEOUT_MS);
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, out, timedOut }); });
  });
}

const same = (a, b) => a === b || (typeof b === 'boolean' && String(a) === String(b));

// The Date column as the workflow writes it ($now.format('yyyy-MM-dd hh:mm a')), for a moment in a timezone.
function sheetDate(date, timeZone) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: true }).formatToParts(date).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute} ${p.dayPeriod.toUpperCase()}`;
}

function check(s, execution, st, assistantId, okDates) {
  const problems = [];
  const exp = s.expect;
  const rd = execution?.data?.resultData?.runData ?? {};
  const runs = (n) => rd[n]?.length ?? 0;
  const branches = (n) => (rd[n] ?? []).map((r) => (r.data?.main?.[0]?.length ? 'true' : r.data?.main?.[1]?.length ? 'false' : '-'));

  if (!execution) problems.push('no execution found in n8n');
  else if (execution.status !== 'success') {
    const e = execution.data?.resultData?.error;
    problems.push(`execution ${execution.status} at "${execution.data?.resultData?.lastNodeExecuted}": ${e?.message ?? '?'} ${e?.description ?? ''}`.trim());
  }
  if (st.unexpected.length) problems.push(`unexpected requests: ${st.unexpected.join('; ')}`);
  if (st.leadServed !== 1) problems.push(`lead fetched ${st.leadServed} times`);

  if (exp.noCall) {
    if (st.callBodyRaw !== null) problems.push('a call was placed');
    if (runs('vapi')) problems.push('vapi node ran');
  } else if (!st.callBody) {
    problems.push(`body sent to Vapi is not valid JSON: ${st.callBodyRaw}`);
  } else {
    const b = st.callBody, v = b.assistantOverrides?.variableValues ?? {};
    if (b.customers?.[0]?.number !== exp.number) problems.push(`called ${b.customers?.[0]?.number}, expected ${exp.number}`);
    if (v.lead_name !== s.lead.Name) problems.push(`lead_name ${JSON.stringify(v.lead_name)}`);
    if (v.lead_company_name !== s.lead['Company Name']) problems.push(`lead_company_name ${JSON.stringify(v.lead_company_name)}`);
    if (v.lead_request !== s.lead.Request) problems.push(`lead_request ${JSON.stringify(v.lead_request)}`);
    if (b.assistantId !== assistantId) problems.push(`assistantId ${b.assistantId}`);
  }

  if (st.rows.length !== 1) problems.push(`expected 1 sheet row, got ${st.rows.length} (${st.rows.map((r) => r.node).join(', ')})`);
  const row = st.rows[0]?.row ?? {};
  if (st.rows[0] && st.rows[0].node !== exp.log) problems.push(`logged by "${st.rows[0].node}", expected "${exp.log}"`);
  if (row.Status !== exp.status) problems.push(`Status ${JSON.stringify(row.Status)}, expected ${JSON.stringify(exp.status)}`);
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2} (AM|PM)$/.test(row.Date ?? '')) problems.push(`Date ${JSON.stringify(row.Date)}`);
  else if (okDates.size && !okDates.has(row.Date)) problems.push(`Date ${row.Date} is not the current ${TIMEZONE} time`);
  for (const [col, key] of [['Name', 'Name'], ['Phone', 'Phone Number'], ['Email', 'Email'], ['Company', 'Company Name'], ['Role', 'Role'], ['Request', 'Request'], ['Company Size', 'Company Size']]) {
    if (row[col] !== s.lead[key]) problems.push(`${col} ${JSON.stringify(row[col])}, expected ${JSON.stringify(s.lead[key])}`);
  }
  for (const [col, want] of Object.entries(exp.answers ?? {})) {
    if (!same(row[col], want)) problems.push(`${col} ${JSON.stringify(row[col])}, expected ${JSON.stringify(want)}`);
  }

  const timedOutBranches = branches('Timed Out?');
  if (exp.timeout) {
    if (timedOutBranches.length < 2 || timedOutBranches.at(-1) !== 'true' || timedOutBranches.slice(0, -1).some((b) => b !== 'false')) {
      problems.push(`Timed Out? branches ${timedOutBranches.join(',')}: expected false,...,true`);
    }
  } else {
    if (timedOutBranches.includes('true')) problems.push('Timed Out? fired on a normal call');
    if (exp.polls !== undefined && runs('Get Call Details') !== exp.polls) problems.push(`polled ${runs('Get Call Details')} times, expected ${exp.polls}`);
  }

  // Path, in execution order, with repeat counts.
  const path = Object.entries(rd)
    .map(([name, r]) => [name, r[0]?.startTime ?? 0, r.length])
    .sort((a, b) => a[1] - b[1])
    .filter(([n]) => !['Test Start', 'Fetch Test Lead', 'On form submission'].includes(n))
    .map(([n, , k]) => (k > 1 ? `${n} x${k}` : n))
    .join(' > ');
  return { problems, path, row, polls: runs('Get Call Details') };
}

// ---------------------------------------------------------------- main

const TIMEZONE = wf.settings?.timezone; // the Date column must be written in this timezone
const assistantId = wf.nodes.find((n) => n.name === 'vapi')?.parameters.jsonBody.match(/"assistantId": "([^"]+)"/)?.[1];
const selected = only ? SCENARIOS.filter((s) => only.includes(s.key)) : SCENARIOS;
if (only && selected.length !== only.length) fail(`Unknown scenario in --only. Use: ${SCENARIOS.map((s) => s.key).join(', ')}`);

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const root = `http://127.0.0.1:${server.address().port}`;
console.log(`SIMULATION: no phone calls, no Google Sheets writes. Vapi and the sheet are mocked at ${root}`);

// Deploy one harness per scenario (update by name if it is still there from a --keep run).
// execute-batch silently skips IDs without a digit (it filters them with /\d+/), so recreate those.
const existing = await listHarnesses();
const ids = {};
for (const s of selected) {
  const harness = makeHarness(wf, s, `${root}/s/${s.key}`);
  const found = existing.find((w) => w.name === harness.name);
  if (found?.active) await api('POST', `/workflows/${found.id}/deactivate`);
  let id = found ? (await api('PUT', `/workflows/${found.id}`, harness), found.id) : (await api('POST', '/workflows', harness)).id;
  for (let tries = 0; !/\d/.test(id); tries++) {
    if (tries === 10) fail(`Could not get a workflow ID with a digit for "${harness.name}".`);
    await api('DELETE', `/workflows/${id}`);
    id = (await api('POST', '/workflows', harness)).id;
  }
  ids[s.key] = id;
}
console.log(`deployed ${selected.length} harness workflows (inactive, no credentials); starting n8n once for all of them ...`);

const startedAt = Date.now();
const outputFile = join(tmpdir(), `n8n-simulate-${process.pid}.json`);
const batch = await runBatch(Object.values(ids), outputFile);
rmSync(outputFile, { force: true });
console.log(`n8n finished in ${Math.round((Date.now() - startedAt) / 1000)} s${batch.timedOut ? ' (killed: timed out)' : ''}`);
console.log(TIMEZONE ? `Date column checked against the current ${TIMEZONE} time\n` : 'workflow has no timezone set: Date column not checked against a timezone\n');

// Every Date the rows could carry: each minute from the batch start to now, in the workflow timezone.
const okDates = new Set();
if (TIMEZONE) for (let t = startedAt - 60_000; t <= Date.now() + 60_000; t += 30_000) okDates.add(sheetDate(new Date(t), TIMEZONE));

const results = [];
for (const s of selected) {
  const list = await api('GET', `/executions?workflowId=${ids[s.key]}&includeData=true&limit=5`);
  const execution = (list.data ?? []).filter((e) => Date.parse(e.startedAt) >= startedAt - 5_000)
    .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))[0];
  const st = state.get(s.key);
  const r = check(s, execution, st, assistantId, okDates);
  results.push(r);
  console.log(`${r.problems.length ? 'FAIL' : 'PASS'}  ${s.key.padEnd(19)} ${s.what}`);
  console.log(`      -> ${r.row.Status ?? '(no row)'}   [${st.rows[0]?.node ?? 'nothing logged'}, ${r.polls} poll${r.polls === 1 ? '' : 's'}]`);
  for (const p of r.problems) console.log(`      ! ${p}`);
  if (verbose) {
    console.log(`      path: ${r.path}`);
    if (st.callBodyRaw !== null) console.log(`      sent to Vapi: ${st.callBodyRaw.replace(/\s*\n\s*/g, ' ')}`);
    console.log(`      row: ${JSON.stringify(r.row)}`);
  }
}
if (strayRequests.length) console.log(`\n! requests for unknown scenarios: ${strayRequests.join('; ')}`);
if (results.some((r) => r.problems.length) || batch.code !== 0) console.log(`\nn8n output (last lines):\n${batch.out.trim().split('\n').slice(-15).join('\n')}`);
server.close();

if (keep) {
  console.log(`\nkept the harness workflows in n8n: ${N8N_URL}/home/workflows`);
} else {
  for (const w of await listHarnesses()) await api('DELETE', `/workflows/${w.id}`);
  console.log('\nremoved the harness workflows from n8n');
}

const failed = results.filter((r) => r.problems.length).length;
console.log(`\n${results.length - failed}/${results.length} scenarios passed`);
process.exit(failed || strayRequests.length ? 1 : 0);
