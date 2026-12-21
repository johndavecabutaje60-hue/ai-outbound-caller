// Build step: fills your account's IDs into the public workflow files.
//
// The workflows in workflows/ are published, so every value that belongs to one account
// (Vapi assistant, phone number and structured-output IDs, Google Sheet and Calendar IDs) is a
// placeholder there, such as YOUR_VAPI_ASSISTANT_ID. Your real values live in
// account.config.json, which git ignores. This script writes import-ready copies to dist/.
//
// Usage:
//   node scripts/build.mjs                         workflows/*.json + account.config.json -> dist/*.json
//   node scripts/build.mjs --to-public <in> <out>  turn a workflow exported from n8n back into a public file
//   node scripts/build.mjs --check                 fail if a staged file holds one of your IDs
//                                                  (the pre-commit hook in .githooks/ runs this)
//
// account.config.json maps each placeholder to your value (copy account.config.example.json).
// Keys starting with "_" are notes. A key can also be ordinary text, such as the form's example
// phone number, which is then swapped for your value in the same way.

import { readFileSync, writeFileSync, readdirSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const CONFIG = join(ROOT, 'account.config.json');
const WORKFLOWS_DIR = join(ROOT, 'workflows');
const DIST_DIR = join(ROOT, 'dist');
const PLACEHOLDER = /YOUR_[A-Z0-9_]+/g;
const IS_PLACEHOLDER = /^YOUR_[A-Z0-9_]+$/;
// IDs, calendar addresses and phone numbers only: nothing that would need escaping inside a
// JSON string or an n8n expression.
const SAFE_VALUE = /^[\w@.+\- ]+$/;

// [key, value] pairs from account.config.json, without notes and empty values.
export function loadConfig(path = CONFIG) {
  if (!existsSync(path)) return null;
  const pairs = [];
  for (const [key, value] of Object.entries(JSON.parse(readFileSync(path, 'utf8')))) {
    if (key.startsWith('_') || value === '') continue;
    if (typeof value !== 'string' || !SAFE_VALUE.test(value)) {
      throw new Error(`account.config.json: "${key}" must be an ID (letters, digits, @ . _ + - and spaces)`);
    }
    pairs.push([key, value]);
  }
  return pairs;
}

// Longest first, so a key or value that contains another one is replaced whole.
const swap = (text, pairs, from, to) =>
  [...pairs].sort((a, b) => b[from].length - a[from].length).reduce((t, p) => t.split(p[from]).join(p[to]), text);
export const fillIn = (text, pairs) => swap(text, pairs, 0, 1);
export const toPublic = (text, pairs) => swap(text, pairs, 1, 0);

// The values in a workflow that belong to one account: the Vapi assistant and phone number IDs
// in a request body, structured-output IDs, Google Sheet IDs and Calendar IDs. In the public
// files, each one must be a placeholder.
export function accountValues(wf) {
  const found = [];
  const patterns = [
    /"(?:assistantId|phoneNumberId)"\s*:\s*"([^"]*)"/g,
    /structuredOutputs\?\.\['([^']*)'\]/g,
    /docs\.google\.com\/spreadsheets\/d\/([^/?#"]+)/g,
  ];
  const walk = (v, node, key) => {
    if (typeof v === 'string') {
      for (const re of patterns) for (const m of v.matchAll(re)) found.push({ node, value: m[1] });
    } else if (v && typeof v === 'object') {
      if (v.__rl && (key === 'documentId' || key === 'calendar')) found.push({ node, value: String(v.value) });
      for (const [k, x] of Object.entries(v)) walk(x, node, k);
    }
  };
  for (const n of wf.nodes ?? []) walk(n.parameters, n.name, '');
  return found;
}

const nodesWithIds = (wf) =>
  [...new Set(accountValues(wf).filter((x) => !IS_PLACEHOLDER.test(x.value)).map((x) => `"${x.node}"`))];

export function build() {
  const pairs = loadConfig();
  if (!pairs) throw new Error('No account.config.json. Copy account.config.example.json to account.config.json and fill in your IDs.');
  mkdirSync(DIST_DIR, { recursive: true });
  let skipped = 0;
  for (const file of readdirSync(WORKFLOWS_DIR).filter((f) => f.endsWith('.json')).sort()) {
    const text = fillIn(readFileSync(join(WORKFLOWS_DIR, file), 'utf8'), pairs);
    const missing = [...new Set(text.match(PLACEHOLDER))];
    if (missing.length) {
      console.log(`skipped ${file}: add ${missing.join(', ')} to account.config.json`);
      skipped++;
      continue;
    }
    JSON.parse(text); // still valid JSON
    writeFileSync(join(DIST_DIR, file), text);
    console.log(`built   ${file} -> dist/${file}`);
  }
  return skipped;
}

export function toPublicFile(input, output) {
  const text = toPublic(readFileSync(input, 'utf8'), loadConfig() ?? []);
  const wf = JSON.parse(text);
  if (Object.keys(wf.pinData ?? {}).length) {
    throw new Error(`${input} has pinned data, which can hold real leads. Unpin it in n8n and export again.`);
  }
  const left = nodesWithIds(wf);
  if (left.length) {
    throw new Error(`${left.join(', ')} uses an ID that isn't in account.config.json. Add it there under a YOUR_... name, then run this again.`);
  }
  writeFileSync(output, text);
  console.log(`wrote ${output}, with your IDs replaced by placeholders`);
}

// Problems that would make a commit publish your IDs: checks what is staged, not the working tree.
export function check() {
  const git = (...args) => {
    const r = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    if (r.error) throw r.error;
    return r;
  };
  const problems = [];
  const pairs = loadConfig() ?? [];
  if (pairs.length) {
    const r = git('grep', '--cached', '-l', '-F', ...pairs.flatMap(([, value]) => ['-e', value]));
    if (r.status === 0) for (const f of r.stdout.split('\n').filter(Boolean)) problems.push(`${f}: holds a value from account.config.json`);
    else if (r.status !== 1) throw new Error(`git grep failed: ${r.stderr.trim()}`);
  }
  for (const f of git('ls-files', '--cached', '--', 'workflows/*.json').stdout.split('\n').filter(Boolean)) {
    let wf;
    try {
      wf = JSON.parse(git('show', `:${f}`).stdout);
    } catch {
      problems.push(`${f}: not valid JSON`);
      continue;
    }
    const nodes = nodesWithIds(wf);
    if (nodes.length) problems.push(`${f}: an ID instead of a placeholder in ${nodes.join(', ')}`);
  }
  return problems;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  try {
    if (args[0] === '--check') {
      const problems = check();
      if (problems.length) {
        console.error('Commit stopped: it would publish your private IDs.');
        for (const p of problems) console.error(`  ${p}`);
        console.error('Tracked files use the YOUR_... placeholders. Your real values belong in account.config.json.');
        process.exit(1);
      }
    } else if (args[0] === '--to-public') {
      if (args.length !== 3) throw new Error('usage: node scripts/build.mjs --to-public <exported.json> <workflows/name.json>');
      toPublicFile(args[1], args[2]);
    } else if (!args.length) {
      if (build()) process.exit(1);
    } else {
      throw new Error(`unknown option ${args[0]}`);
    }
  } catch (err) {
    console.error(`build.mjs: ${err.message}`);
    process.exit(1);
  }
}
