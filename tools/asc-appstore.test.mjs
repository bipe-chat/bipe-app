// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: APP-STORE-PERMISSION.md (AGPL section 7)
// Copyright 2026 Bipe contributors

// Tests for the App Store submission (bipe-chat/bipe#604, ADR 0313). Run: node --test tools/*.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { AGE_QUESTIONS, agePlan, appstore, appstorePlan, reviewNotes, screenshotFiles } from './asc-appstore.mjs';

const ageLead = (rows) => `Text.\n\n| Question | Answer | Reason |\n|---|---|---|\n${rows.map(([q, a]) => `| ${q} | ${a} | why |`).join('\n')}`;
const allAnswers = (over = {}) => Object.keys(AGE_QUESTIONS).map((q) => [q, over[q] ?? (AGE_QUESTIONS[q].levels ? 'None' : 'No')]);

const listing = (over = {}) => ({
  platforms: {
    ios: {
      shared: { support_url: 'https://bipe.chat/ajuda/', marketing_url: 'https://bipe.chat/', privacy_url: 'https://bipe.chat/privacidade/', copyright: '2026 Envisioning', primary_category: 'SOCIAL_NETWORKING', secondary_category: 'UTILITIES' },
      locales: { 'pt-BR': { name: 'Bipe Chat', subtitle: 'Sub', promotional_text: 'Promo', description: 'Desc', keywords: 'a,b' }, 'en-US': {} },
    },
  },
  other: { 'Age rating': { lead: ageLead(allAnswers({ 'Messaging and chat': 'Yes', 'User-generated content': 'Yes' })) } },
  ...over,
});

test('age plan maps every question to the App Store attributes', () => {
  const a = agePlan(listing());
  assert.equal(a.messagingAndChat, true);
  assert.equal(a.userGeneratedContent, true);
  assert.equal(a.advertising, false);
  assert.equal(a.gambling, false);
  assert.equal(a.violenceRealistic, 'NONE');
  assert.equal(a.matureOrSuggestiveThemes, 'NONE');
  assert.equal(a.socialMediaAgeRestricted, false);
});

test('age plan fails on a missing, unknown or unclear row', () => {
  const rows = allAnswers();
  assert.throws(() => agePlan({ other: { 'Age rating': { lead: ageLead(rows.slice(1)) } } }), /missing/);
  assert.throws(() => agePlan({ other: { 'Age rating': { lead: ageLead([...rows, ['Pets', 'No']]) } } }), /unknown question "Pets"/);
  assert.throws(() => agePlan({ other: { 'Age rating': { lead: ageLead(allAnswers({ Advertising: 'Maybe' })) } } }), /not Yes or No/);
  assert.throws(() => agePlan({ other: {} }), /no ## Age rating/);
});

test('the plan takes the locales that have a description', () => {
  const plan = appstorePlan(listing());
  assert.deepEqual(plan.locales.map((l) => l.locale), ['pt-BR']);
  assert.equal(plan.locales[0].info.privacyPolicyUrl, 'https://bipe.chat/privacidade/');
  assert.equal(plan.locales[0].version.supportUrl, 'https://bipe.chat/ajuda/');
  assert.equal(plan.primaryCategory, 'SOCIAL_NETWORKING');
});

test('the review notes carry the invite code', () => {
  assert.match(reviewNotes('CODE-123'), /CODE-123/);
});

function images() {
  const root = mkdtempSync(join(tmpdir(), 'asc-images-'));
  for (const [set, type] of [['iphone69', 'IPHONE_69'], ['ipad13', 'IPAD_PRO_3GEN_129']]) {
    const dir = join(root, set, 'pt-BR');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, '02-b.png'), 'two');
    writeFileSync(join(dir, '01-a.png'), 'one');
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ ascDeviceType: type, exports: [{ order: 2, file: '02-b.png' }, { order: 1, file: '01-a.png' }] }));
  }
  return root;
}

test('screenshot files come in panel order with the API display type', () => {
  const shots = screenshotFiles(images(), 'pt-BR');
  assert.equal(shots.type, 'APP_IPHONE_67');
  assert.deepEqual(shots.files.map((f) => f.split('/').pop()), ['01-a.png', '02-b.png']);
  assert.equal(screenshotFiles(images(), 'en-US'), null);
  assert.equal(screenshotFiles(images(), 'pt-BR', 'ipad13').type, 'APP_IPAD_PRO_3GEN_129');
});

// A fake App Store Connect for a new app: no price, no availability, an empty version 1.0.
function fakeAsc() {
  const calls = [];
  const call = async (method, path, body) => {
    calls.push({ method, path: path.split('?')[0], body });
    const p = path.split('?')[0];
    if (method === 'GET') {
      if (p.endsWith('/appInfos')) return { data: [{ id: 'info', attributes: { state: 'PREPARE_FOR_SUBMISSION' } }] };
      if (p.endsWith('/appInfoLocalizations')) return { data: [{ id: 'il', attributes: { locale: 'pt-BR', name: 'Bipe Chat' } }] };
      if (p.endsWith('/ageRatingDeclaration')) return { data: { id: 'age', attributes: {} } };
      if (p.endsWith('/manualPrices') || p.endsWith('/appAvailabilityV2')) {
        const err = new Error('404');
        err.status = 404;
        throw err;
      }
      if (p.endsWith('/appPricePoints')) return { data: [{ id: 'paid', attributes: { customerPrice: '0.9' } }, { id: 'free', attributes: { customerPrice: '0.0' } }] };
      if (p === '/v1/territories') return { data: [{ id: 'BRA' }, { id: 'USA' }] };
      if (p === '/v1/builds') return { data: [{ id: 'b960', attributes: { processingState: 'VALID' }, relationships: { preReleaseVersion: { data: { id: 'pre' } } } }], included: [{ type: 'preReleaseVersions', id: 'pre', attributes: { version: '1.0.1' } }] };
      if (p.endsWith('/appStoreVersions')) return { data: [{ id: 'v1', attributes: { versionString: '1.0', appStoreState: 'PREPARE_FOR_SUBMISSION' } }] };
      if (p.endsWith('/appStoreVersionLocalizations')) return { data: [{ id: 'vl', attributes: { locale: 'pt-BR' } }] };
      if (p.endsWith('/appStoreVersionPhasedRelease')) return { data: null };
      if (p.endsWith('/appScreenshotSets')) return { data: [] };
      if (p.endsWith('/appScreenshots')) return { data: [] };
      if (p.endsWith('/build')) return { data: null };
      if (p.endsWith('/betaAppReviewDetail')) return { data: { attributes: { contactFirstName: 'A', contactLastName: 'B', contactPhone: '+55', contactEmail: 'a@b' } } };
      if (p.endsWith('/appStoreReviewDetail')) return { data: null };
      if (p === '/v1/reviewSubmissions') return { data: [] };
      if (p.endsWith('/items')) return { data: [] };
    }
    if (method === 'POST' && p === '/v1/appScreenshotSets') return { data: { id: 'set' } };
    if (method === 'POST' && p === '/v1/appScreenshots') return { data: { id: `s${calls.length}`, attributes: { uploadOperations: [{ method: 'PUT', url: 'https://upload', offset: 0, length: 3, requestHeaders: [] }] } } };
    if (method === 'POST' && p === '/v1/reviewSubmissions') return { data: { id: 'sub', attributes: { state: 'READY_FOR_REVIEW' } } };
    if (method === 'PATCH' && p === '/v1/appStoreVersions/v1') return { data: { id: 'v1', attributes: { ...body.data.attributes } } };
    return { data: {} };
  };
  return { call, calls };
}

const run = (fake, over = {}) => {
  const logs = [];
  const puts = [];
  const result = appstore(fake.call, '960', {
    app: { id: 'app', attributes: {} }, plan: appstorePlan(listing()), images: images(), inviteCode: 'SECRET-CODE',
    put: async (...args) => puts.push(args), log: (l) => logs.push(l), sleep: async () => {}, ...over,
  });
  return { result, logs, puts };
};

test('a new app gets its page, the build and the review details, and no submission without --submit', async () => {
  const fake = fakeAsc();
  const { result, logs, puts } = run(fake);
  const r = await result;
  assert.equal(r.state, 'NOT_SUBMITTED');
  assert.equal(r.version, '1.0.1');
  const has = (method, path) => fake.calls.some((c) => c.method === method && c.path === path);
  assert.ok(has('POST', '/v1/appPriceSchedules'));
  const avail = fake.calls.find((c) => c.path === '/v2/appAvailabilities');
  assert.deepEqual(avail.body.included.map((t) => [t.relationships.territory.data.id, t.attributes.available]), [['BRA', true], ['USA', false]]);
  const price = fake.calls.find((c) => c.path === '/v1/appPriceSchedules');
  assert.equal(price.body.included[0].relationships.appPricePoint.data.id, 'free');
  assert.equal(fake.calls.find((c) => c.method === 'PATCH' && c.path === '/v1/appStoreVersions/v1').body.data.attributes.versionString, '1.0.1');
  assert.ok(has('PATCH', '/v1/appStoreVersions/v1/relationships/build'));
  assert.ok(has('POST', '/v1/appStoreVersionPhasedReleases'));
  assert.equal(puts.length, 4);
  const review = fake.calls.find((c) => c.path === '/v1/appStoreReviewDetails');
  assert.match(review.body.data.attributes.notes, /SECRET-CODE/);
  assert.equal(review.body.data.attributes.demoAccountRequired, false);
  assert.ok(!has('POST', '/v1/reviewSubmissions'));
  assert.ok(!logs.join('\n').includes('SECRET-CODE'));
  const age = fake.calls.find((c) => c.path === '/v1/ageRatingDeclarations/age');
  assert.equal(Object.keys(age.body.data.attributes).length, Object.keys(appstorePlan(listing()).age).length);
});

test('--submit sends the version to App Review', async () => {
  const fake = fakeAsc();
  const r = await run(fake, { submit: true }).result;
  assert.equal(r.state, 'WAITING_FOR_REVIEW');
  assert.ok(fake.calls.some((c) => c.method === 'POST' && c.path === '/v1/reviewSubmissionItems'));
  const sent = fake.calls.find((c) => c.method === 'PATCH' && c.path === '/v1/reviewSubmissions/sub');
  assert.equal(sent.body.data.attributes.submitted, true);
});

test('no invite code or no screenshots stops the run before any write', async () => {
  const fake = fakeAsc();
  await assert.rejects(run(fake, { inviteCode: '' }).result, /REVIEW_INVITE_CODE/);
  await assert.rejects(run(fake, { images: mkdtempSync(join(tmpdir(), 'none-')) }).result, /no store images for iphone69 pt-BR, ipad13 pt-BR/);
  assert.equal(fake.calls.filter((c) => c.method !== 'GET').length, 0);
});
