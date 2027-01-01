#!/usr/bin/env node
// Refresh the bundled Return Right machine snapshot (public/rvm-locations.json).
//
// Can Return? is snapshot-only: it makes no live return-point requests at
// runtime (docs/ROADMAP.md decision 2). This script is the documented refresh
// path. It can pull the list from the BCRS BTS endpoint when that endpoint is
// reachable (it answered HTTP 403 from every egress we tried on 2026-12-31,
// including from CT100), or import a JSON export captured on a Singapore
// network:
//
//   # 1. Try the upstream endpoint directly (works only where it is reachable)
//   node scripts/refresh-rvm-snapshot.mjs
//
//   # 2. Import a saved export (API response {data:[...]}, an existing
//   #    snapshot {scrapedAt,count,locations}, or a plain array) — e.g. saved
//   #    from a Singapore browser or device. scrapedAt defaults to the file's
//   #    own scrapedAt if it has one, otherwise to now (UTC).
//   node scripts/refresh-rvm-snapshot.mjs --file ~/bts-locations-2027-01-01.json
//   node scripts/refresh-rvm-snapshot.mjs --file export.json --scraped-at 2027-01-01T00:00:00Z
//
// Options:
//   --file <path>         Read locations from a local JSON export instead of the API.
//   --scraped-at <ISO>    Override the capture timestamp written to scrapedAt.
//   --out <path>          Output path (default: public/rvm-locations.json).
//   --min <n>             Minimum accepted location count (default: 1000).
//   --dry-run             Validate and print the summary without writing.
//
// Exit code 0 on success, 1 on any failure (upstream unreachable, bad payload).

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const API_URL = 'https://bts.bcrs.sg/api/v1/locations';
const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, '..');
const DEFAULT_OUT = resolve(REPO_ROOT, 'public/rvm-locations.json');
const DEFAULT_MIN = 1000;
const TIMEOUT_MS = 15_000;

function parseArgs(argv) {
  const opts = { file: null, scrapedAt: null, out: DEFAULT_OUT, min: DEFAULT_MIN, dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) fail(`${arg} needs a value`);
      return argv[++i];
    };
    if (arg === '--file') opts.file = next();
    else if (arg === '--scraped-at') opts.scrapedAt = next();
    else if (arg === '--out') opts.out = next();
    else if (arg === '--min') opts.min = Number(next());
    else if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--help' || arg === '-h') {
      console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 32).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
      process.exit(0);
    } else fail(`unknown argument: ${arg}`);
  }
  if (!Number.isFinite(opts.min) || opts.min < 1) fail('--min must be a positive number');
  if (opts.scrapedAt !== null && Number.isNaN(Date.parse(opts.scrapedAt))) {
    fail(`--scraped-at is not an ISO timestamp: ${opts.scrapedAt}`);
  }
  return opts;
}

function fail(message) {
  console.error(`refresh-rvm-snapshot: ${message}`);
  process.exit(1);
}

async function fetchUpstream() {
  console.log(`Probing ${API_URL} …`);
  let res;
  try {
    res = await fetch(API_URL, {
      redirect: 'follow',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { accept: 'application/json' },
    });
  } catch (err) {
    fail(
      `upstream request failed (${err?.message || err}).\n` +
        'The BCRS BTS endpoint is not reachable from here. Capture the machine list from a\n' +
        'Singapore network and import it with --file (see docs/ARCHITECTURE.md, "Return-point snapshot").',
    );
  }
  const body = await res.text();
  const ct = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  console.log(`Upstream answered HTTP ${res.status} ${ct || '(no content-type)'} (${body.length} B)`);
  if (!res.ok) {
    fail(
      `upstream returned HTTP ${res.status} (server: ${res.headers.get('server') || 'unknown'}).\n` +
        'The endpoint is not usable from this network; import a --file export captured from a\n' +
        'Singapore network instead. See docs/ARCHITECTURE.md, "Return-point snapshot".',
    );
  }
  if (ct !== 'application/json') {
    fail(`upstream returned content-type ${ct || '(none)'}, expected application/json`);
  }
  try {
    return JSON.parse(body);
  } catch (err) {
    fail(`upstream body does not parse as JSON (${err.message})`);
  }
}

function loadFile(path) {
  const abs = resolve(path);
  if (!existsSync(abs)) fail(`--file not found: ${abs}`);
  let raw;
  try {
    raw = JSON.parse(readFileSync(abs, 'utf8'));
  } catch (err) {
    fail(`${abs} does not parse as JSON (${err.message})`);
  }
  return raw;
}

/** Accept {data:[...]} (API response), {locations:[...]} (snapshot), or [...]. */
function extractLocations(doc) {
  if (Array.isArray(doc)) return doc;
  if (doc && Array.isArray(doc.data)) return doc.data;
  if (doc && Array.isArray(doc.locations)) return doc.locations;
  fail('payload has no locations array (expected {data:[…]}, {locations:[…]} or […])');
}

function num(value) {
  const n = typeof value === 'number' ? value : parseFloat(value);
  return Number.isFinite(n) ? n : null;
}

/** Normalise one raw location into the snapshot schema; returns null if unusable. */
function normalise(raw, index) {
  if (!raw || typeof raw !== 'object') {
    fail(`location #${index} is not an object`);
  }
  const id = raw.id ?? raw._id ?? raw.locationId;
  const name = raw.name ?? raw.locationName;
  const lat = num(raw.lat ?? raw.latitude);
  const lng = num(raw.lng ?? raw.longitude);
  const status = typeof raw.status === 'string' ? raw.status.trim().toUpperCase() : '';
  const problems = [];
  if (id === undefined || id === null || String(id).trim() === '') problems.push('id');
  if (typeof name !== 'string' || name.trim() === '') problems.push('name');
  if (lat === null || lat === 0) problems.push('lat');
  if (lng === null || lng === 0) problems.push('lng');
  if (!status) problems.push('status');
  if (problems.length) {
    fail(`location #${index} (${JSON.stringify(id ?? name ?? null)}) is missing/invalid: ${problems.join(', ')}`);
  }
  const out = {
    id: typeof id === 'number' ? id : String(id),
    name: name.trim(),
    address: String(raw.address ?? raw.streetAddress ?? '').trim(),
    postalCode: String(raw.postalCode ?? raw.postal ?? '').trim(),
    lat,
    lng,
    status,
    hours: String(raw.hours ?? raw.rvmOpeningHours ?? raw.operatingHours ?? '').trim(),
  };
  if (raw.supplier !== undefined) out.supplier = raw.supplier;
  if (raw.color !== undefined) out.color = raw.color;
  return out;
}

function histogram(locations) {
  const counts = new Map();
  for (const l of locations) counts.set(l.status, (counts.get(l.status) || 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([status, n]) => `${status} ${n}`).join(', ');
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const source = opts.file ? loadFile(opts.file) : await fetchUpstream();
  const rawLocations = extractLocations(source);
  if (rawLocations.length === 0) fail('payload contains zero locations');

  const fileScrapedAt = source && !Array.isArray(source) && typeof source.scrapedAt === 'string' ? source.scrapedAt : null;
  const scrapedAt = opts.scrapedAt || fileScrapedAt || new Date().toISOString();
  if (Number.isNaN(Date.parse(scrapedAt))) fail(`scrapedAt would be invalid: ${scrapedAt}`);

  const locations = rawLocations.map(normalise);

  const seen = new Set();
  for (const l of locations) {
    const key = String(l.id);
    if (seen.has(key)) fail(`duplicate location id: ${key}`);
    seen.add(key);
  }
  if (locations.length < opts.min) {
    fail(`only ${locations.length} locations, expected >= ${opts.min} (override with --min)`);
  }

  const snapshot = { scrapedAt, count: locations.length, locations };
  const summary =
    `scrapedAt ${scrapedAt}\n` +
    `count ${locations.length}\n` +
    `statuses ${histogram(locations)}\n` +
    `source ${opts.file ? resolve(opts.file) : API_URL}`;

  if (opts.dryRun) {
    console.log(`dry run — nothing written\n${summary}`);
    return;
  }
  writeFileSync(opts.out, JSON.stringify(snapshot) + '\n');
  console.log(`wrote ${opts.out}\n${summary}`);
}

main().catch((err) => {
  console.error(`refresh-rvm-snapshot crashed: ${err?.stack || err}`);
  process.exit(1);
});
