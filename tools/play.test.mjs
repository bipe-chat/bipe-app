// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: APP-STORE-PERMISSION.md (AGPL section 7)
// Copyright 2026 Bipe contributors

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { accessToken, assertion, check, client, highestVersionCode, listingPlan, printPlan, promote, resolveToken, rollout, sendListing, upload, API, SCOPE, UPLOAD_API } from './play.mjs';

const PKG = 'chat.bipe.app';
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const account = {
  clientEmail: 'ci@synthetic.iam.gserviceaccount.com',
  privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  tokenUri: 'https://oauth2.example.test/token',
};

test('play assertion is an RS256 JWT for the androidpublisher scope that the public key verifies', () => {
  const jwt = assertion({ ...account, now: 1000 });
  const [h, p, s] = jwt.split('.');
  assert.deepEqual(JSON.parse(Buffer.from(h, 'base64url')), { alg: 'RS256', typ: 'JWT' });
  assert.deepEqual(JSON.parse(Buffer.from(p, 'base64url')), { iss: account.clientEmail, scope: SCOPE, aud: account.tokenUri, iat: 1000, exp: 4600 });
  assert.ok(verify('sha256', Buffer.from(`${h}.${p}`), publicKey, Buffer.from(s, 'base64url')));
});

test('play access token uses the JWT bearer grant and fails closed', async () => {
  let sent;
  const ok = async (url, init) => {
    sent = { url, init };
    return new Response(JSON.stringify({ access_token: 'synthetic-token' }), { status: 200 });
  };
  assert.equal(await accessToken(account, ok), 'synthetic-token');
  assert.equal(sent.url, account.tokenUri);
  assert.equal(new URLSearchParams(sent.init.body).get('grant_type'), 'urn:ietf:params:oauth:grant-type:jwt-bearer');
  const refused = async () => new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 });
  await assert.rejects(accessToken(account, refused), /token request failed: 400 invalid_grant/);
});

// A fake Play API: records calls, answers from a table, fails on anything else.
function fakePlay(answers) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ method: init.method, url, headers: init.headers, body: init.body });
    const key = `${init.method} ${url}`;
    if (!(key in answers)) return new Response(JSON.stringify({ error: { message: `unexpected ${key}` } }), { status: 500 });
    const answer = answers[key];
    return new Response(answer === null ? '' : JSON.stringify(answer), { status: 200 });
  };
  return { call: client('synthetic-token', fetchImpl), calls };
}

const base = `${API}/applications/${PKG}`;

test('play token: PLAY_ACCESS_TOKEN wins, the JSON key is the fallback, nothing set fails closed', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'play-key-'));
  const keyPath = join(dir, 'play.json');
  writeFileSync(keyPath, JSON.stringify({ type: 'service_account', client_email: account.clientEmail, private_key: account.privateKey, token_uri: account.tokenUri }));
  const fetchImpl = async () => ({ ok: true, status: 200, json: async () => ({ access_token: 'from-key' }) });
  assert.equal(await resolveToken({ PLAY_ACCESS_TOKEN: 'from-wif', PLAY_SERVICE_ACCOUNT_PATH: keyPath }, fetchImpl), 'from-wif');
  assert.equal(await resolveToken({ PLAY_SERVICE_ACCOUNT_PATH: keyPath }, fetchImpl), 'from-key');
  await assert.rejects(resolveToken({}, fetchImpl), /PLAY_ACCESS_TOKEN/);
});

test('play check reads bundles and APKs of a throwaway edit and needs a higher versionCode', async () => {
  const answers = {
    [`POST ${base}/edits`]: { id: 'E1' },
    [`GET ${base}/edits/E1/bundles`]: { bundles: [{ versionCode: 410 }, { versionCode: 702 }] },
    [`GET ${base}/edits/E1/apks`]: { apks: [{ versionCode: 9 }] },
    [`DELETE ${base}/edits/E1`]: null,
  };
  const log = console.log;
  console.log = () => {};
  try {
    const { call, calls } = fakePlay(answers);
    assert.equal(await highestVersionCode(call, PKG), 702);
    assert.ok(!calls.some((c) => c.url.endsWith(':commit')));
    assert.equal(calls.at(-1).method, 'DELETE');
    assert.equal(calls[0].headers.Authorization, 'Bearer synthetic-token');
    assert.equal(await check(fakePlay(answers).call, PKG, 703), 702);
    await assert.rejects(check(fakePlay(answers).call, PKG, 702), /not higher than 702/);
  } finally {
    console.log = log;
  }
});

test('play check of a new app with nothing uploaded accepts any versionCode', async () => {
  const { call } = fakePlay({
    [`POST ${base}/edits`]: { id: 'E2' },
    [`GET ${base}/edits/E2/bundles`]: {},
    [`GET ${base}/edits/E2/apks`]: {},
    [`DELETE ${base}/edits/E2`]: null,
  });
  assert.equal(await highestVersionCode(call, PKG), 0);
});

test('play upload sends the AAB, sets the internal track and commits', async () => {
  const aab = Buffer.from('synthetic aab');
  const { call, calls } = fakePlay({
    [`POST ${base}/edits`]: { id: 'E3' },
    [`POST ${UPLOAD_API}/applications/${PKG}/edits/E3/bundles?uploadType=media`]: { versionCode: 703, sha256: 'x' },
    [`PUT ${base}/edits/E3/tracks/internal`]: {},
    [`POST ${base}/edits/E3:commit`]: { id: 'E3' },
  });
  const log = console.log;
  console.log = () => {};
  try {
    assert.equal(await upload(call, PKG, aab, 'internal', { releaseName: '26.10.2 (703)' }), 703);
  } finally {
    console.log = log;
  }
  assert.deepEqual(calls.map((c) => c.method), ['POST', 'POST', 'PUT', 'POST']);
  assert.equal(calls[1].headers['Content-Type'], 'application/octet-stream');
  assert.equal(calls[1].body, aab);
  assert.deepEqual(JSON.parse(calls[2].body), {
    track: 'internal',
    releases: [{ name: '26.10.2 (703)', versionCodes: ['703'], status: 'completed' }],
  });
});

test('play upload refuses tracks other than internal and discards a failed edit', async () => {
  await assert.rejects(upload(fakePlay({}).call, PKG, Buffer.alloc(1), 'production'), /track production is not allowed/);
  const { call, calls } = fakePlay({
    [`POST ${base}/edits`]: { id: 'E4' },
    [`DELETE ${base}/edits/E4`]: null,
  });
  await assert.rejects(upload(call, PKG, Buffer.alloc(1), 'internal'), /failed: 500/);
  assert.equal(calls.at(-1).method, 'DELETE');
  assert.ok(!calls.some((c) => c.url.endsWith(':commit')));
});

// Store listing (bipe-chat/bipe#457). Synthetic listing and images; the real text is checked in bipe-shared.
const ROWS = [{ slug: 'aviso-golpe' }, { slug: 'pedidos' }];
const listingOf = (rows) => ({ screenshots: { 'pt-BR': rows, 'en-US': rows } });
const synthetic = {
  listing: listingOf(ROWS),
  text: (locale) => ({ language: locale, title: 'Bipe Chat', shortDescription: `short ${locale}`, fullDescription: `full ${locale}` }),
};

function images({ capture = 'iphone69', rows = ROWS } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'play-listing-'));
  for (const locale of ['pt-BR', 'en-US']) {
    const write = (set, exports) => {
      mkdirSync(join(dir, set, locale), { recursive: true });
      for (const e of exports) writeFileSync(join(dir, set, locale, e.file), 'png');
      writeFileSync(join(dir, set, locale, 'manifest.json'), JSON.stringify({ exports }));
    };
    write('play-phone', rows.map((r, i) => ({ order: i + 1, slug: r.slug, file: `${i + 1}-${r.slug}.png`, title: r.slug, sub: null, capture: `${capture}/light/${locale}/${r.slug}@acai.png` })));
    write('play-feature', [{ order: 1, slug: 'feature-graphic', file: '01-feature-graphic.png', capture: `${capture}/light/${locale}/aviso-golpe.png` }]);
  }
  return dir;
}

test('play listing plan has the text, the panels in table order and the feature graphic per locale', () => {
  const plan = listingPlan(synthetic, images());
  assert.deepEqual(plan.problems, []);
  assert.deepEqual(plan.locales.map((l) => l.locale), ['pt-BR', 'en-US']);
  assert.deepEqual(plan.locales[0].phoneScreenshots.map((e) => e.slug), ['aviso-golpe', 'pedidos']);
  assert.equal(plan.locales[1].featureGraphic.length, 1);
  const lines = [];
  printPlan(plan, PKG, (l) => lines.push(l));
  assert.ok(lines.includes('  title: Bipe Chat'));
  assert.ok(lines.some((l) => l.startsWith('    2. pedidos')));
});

test('play listing plan sends the first 8 panels and names the rest', () => {
  const rows = Array.from({ length: 9 }, (_, i) => ({ slug: `panel-${i + 1}` }));
  const plan = listingPlan({ ...synthetic, listing: listingOf(rows) }, images({ rows }));
  assert.deepEqual(plan.problems, []);
  assert.equal(plan.locales[0].phoneScreenshots.length, 8);
  assert.deepEqual(plan.locales[0].left.map((e) => e.slug), ['panel-9']);
  const lines = [];
  printPlan(plan, PKG, (l) => lines.push(l));
  assert.ok(lines.includes('  not on Play (limit 8): panel-9'));
});

test('play listing plan refuses missing images, too few panels and long text', () => {
  const one = [{ slug: 'aviso-golpe' }];
  const few = listingPlan({ ...synthetic, listing: listingOf(one) }, images({ rows: one }));
  assert.ok(few.problems.some((p) => p.includes('1 phone screenshots, Play takes 2 to 8')));
  const order = listingPlan({ ...synthetic, listing: listingOf([...ROWS].reverse()) }, images());
  assert.ok(order.problems.some((p) => p.includes('differ from the appstore.md screenshot table')));
  const empty = listingPlan(synthetic, mkdtempSync(join(tmpdir(), 'play-empty-')));
  assert.ok(empty.problems.some((p) => p.includes('no play-phone images')));
  const long = listingPlan({ ...synthetic, text: (locale) => ({ ...synthetic.text(locale), title: 'x'.repeat(31) }) }, images());
  assert.ok(long.problems.some((p) => p.includes('title has 31 characters, limit 30')));
});

test('play listing sends text and images in one edit and commits', async () => {
  const plan = listingPlan(synthetic, images());
  const answers = { [`POST ${base}/edits`]: { id: 'E5' }, [`POST ${base}/edits/E5:commit`]: { id: 'E5' } };
  for (const locale of ['pt-BR', 'en-US']) {
    answers[`PUT ${base}/edits/E5/listings/${locale}`] = {};
    for (const type of ['phoneScreenshots', 'featureGraphic']) {
      answers[`DELETE ${base}/edits/E5/listings/${locale}/${type}`] = {};
      answers[`POST ${UPLOAD_API}/applications/${PKG}/edits/E5/listings/${locale}/${type}?uploadType=media`] = { image: {} };
    }
  }
  const { call, calls } = fakePlay(answers);
  const log = console.log;
  console.log = () => {};
  try {
    await sendListing(call, PKG, plan, { read: () => Buffer.from('png') });
  } finally {
    console.log = log;
  }
  assert.equal(calls.at(-1).url, `${base}/edits/E5:commit`);
  assert.deepEqual(JSON.parse(calls[1].body), synthetic.text('pt-BR'));
  const uploads = calls.filter((c) => c.url.includes('/upload/'));
  assert.equal(uploads.length, 6);
  assert.equal(uploads[0].headers['Content-Type'], 'image/png');
});

test('play listing never sends a plan with problems and discards a failed edit', async () => {
  const bad = listingPlan(synthetic, mkdtempSync(join(tmpdir(), 'play-empty-')));
  const none = fakePlay({});
  await assert.rejects(sendListing(none.call, PKG, bad), /listing not sent/);
  assert.equal(none.calls.length, 0);
  const { call, calls } = fakePlay({ [`POST ${base}/edits`]: { id: 'E6' }, [`DELETE ${base}/edits/E6`]: null });
  await assert.rejects(sendListing(call, PKG, listingPlan(synthetic, images()), { read: () => Buffer.alloc(1) }), /failed: 500/);
  assert.equal(calls.at(-1).method, 'DELETE');
  assert.ok(!calls.some((c) => c.url.endsWith(':commit')));
});

// --- promote (ADR 0313) ---

function fakeTracks(internal) {
  const calls = [];
  const call = async (method, url, opts = {}) => {
    calls.push({ method, url, body: opts.body });
    if (method === 'POST' && url.endsWith('/edits')) return { id: 'e1' };
    if (method === 'GET' && url.endsWith('/tracks/internal')) return { track: 'internal', releases: internal };
    return {};
  };
  return { call, calls };
}

test('rollout is everyone at 1 and a staged fraction below 1', () => {
  assert.deepEqual(rollout(1), { status: 'completed' });
  assert.deepEqual(rollout('0.05'), { status: 'inProgress', userFraction: 0.05 });
  assert.throws(() => rollout(0), /not above 0/);
  assert.throws(() => rollout(1.5), /at most 1/);
});

test('promote puts the internal release on production and commits', async () => {
  const fake = fakeTracks([{ name: '1.0.1 (960)', versionCodes: ['960'], status: 'completed', releaseNotes: [{ language: 'pt-BR', text: 'x' }] }]);
  const out = await promote(fake.call, 'chat.bipe.app', 960, 'production');
  assert.deepEqual(out, { name: '1.0.1 (960)', versionCodes: ['960'], status: 'completed', releaseNotes: [{ language: 'pt-BR', text: 'x' }] });
  const put = fake.calls.find((c) => c.method === 'PUT');
  assert.match(put.url, /\/edits\/e1\/tracks\/production$/);
  assert.ok(fake.calls.some((c) => c.method === 'POST' && c.url.endsWith('/edits/e1:commit')));
});

test('promote with a fraction is a staged rollout', async () => {
  const fake = fakeTracks([{ name: 'r', versionCodes: ['960'], status: 'completed' }]);
  const out = await promote(fake.call, 'chat.bipe.app', 960, 'production', { fraction: 0.2 });
  assert.equal(out.status, 'inProgress');
  assert.equal(out.userFraction, 0.2);
});

test('promote fails and discards the edit when internal lacks the versionCode, or the track is not allowed', async () => {
  const fake = fakeTracks([{ name: 'r', versionCodes: ['959'], status: 'completed' }]);
  await assert.rejects(promote(fake.call, 'chat.bipe.app', 960, 'production'), /not on the internal track/);
  assert.ok(fake.calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/edits/e1')));
  assert.ok(!fake.calls.some((c) => c.url.endsWith(':commit')));
  await assert.rejects(promote(fake.call, 'chat.bipe.app', 960, 'beta'), /not allowed/);
});

test('promote on a Play app that was never published saves a draft release', async () => {
  const fake = fakeTracks([{ name: 'r', versionCodes: ['960'], status: 'completed' }]);
  let commits = 0;
  const call = async (method, url, opts = {}) => {
    if (method === 'POST' && url.endsWith(':commit') && ++commits === 1) throw new Error('commit failed: 400 Only releases with status draft may be created on draft app.');
    return fake.call(method, url, opts);
  };
  const out = await promote(call, 'chat.bipe.app', 960, 'production');
  assert.equal(out.status, 'draft');
  assert.equal(commits, 2);
  const puts = fake.calls.filter((c) => c.method === 'PUT');
  assert.equal(puts.length, 2);
  assert.equal(puts[1].body.releases[0].status, 'draft');
});
