// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: APP-STORE-PERMISSION.md (AGPL section 7)
// Copyright 2026 Bipe contributors

// Tests for the TestFlight build age watch (bipe-chat/bipe#1630). Run: node --test tools/*.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ageInDays, needsExpiryAlert, checkLatestBuild, TESTFLIGHT_ALERT_AGE_DAYS } from './testflight-age.mjs';

const now = Date.parse('2026-12-04T08:00:00.000Z');
const day = 24 * 60 * 60 * 1000;

function uploadedDaysAgo(days) {
  return new Date(now - days * day).toISOString();
}

// A fake App Store Connect API with one app and its newest build.
function fakeAsc({ uploadedDate = uploadedDaysAgo(3), version = '946', apps = [{ id: 'A1', attributes: { bundleId: 'chat.bipe.app' } }] } = {}) {
  const calls = [];
  const call = async (method, path) => {
    calls.push(`${method} ${path}`);
    if (path === '/v1/apps?filter[bundleId]=chat.bipe.app') return { data: apps };
    if (path === '/v1/builds?filter[app]=A1&sort=-uploadedDate&limit=1') return { data: [{ id: 'B1', attributes: { version, uploadedDate } }] };
    throw new Error(`unexpected ${method} ${path}`);
  };
  return { call, calls };
}

test('a 74-day-old build is below the alert threshold', () => {
  const uploadedDate = uploadedDaysAgo(74);
  assert.equal(ageInDays(uploadedDate, now), 74);
  assert.equal(needsExpiryAlert(uploadedDate, now), false);
});

test('a 75-day-old build is at the alert threshold', () => {
  const uploadedDate = uploadedDaysAgo(75);
  assert.equal(ageInDays(uploadedDate, now), 75);
  assert.equal(needsExpiryAlert(uploadedDate, now), false);
});

test('a 76-day-old build exceeds the alert threshold', () => {
  const uploadedDate = uploadedDaysAgo(76);
  assert.equal(ageInDays(uploadedDate, now), 76);
  assert.equal(needsExpiryAlert(uploadedDate, now), true);
});

test('an invalid date or time is refused', () => {
  assert.throws(() => ageInDays('not a date', now), /invalid uploadedDate/);
  assert.throws(() => ageInDays(uploadedDaysAgo(1), Number.NaN), /current time is invalid/);
});

test('the watch reads only the newest build of the store app and prints its age', async () => {
  const { call, calls } = fakeAsc();
  const lines = [];
  const report = await checkLatestBuild(call, { now, log: (line) => lines.push(line) });
  assert.deepEqual(calls, ['GET /v1/apps?filter[bundleId]=chat.bipe.app', 'GET /v1/builds?filter[app]=A1&sort=-uploadedDate&limit=1']);
  assert.deepEqual(report, { build: '946', uploadedDate: uploadedDaysAgo(3), age: 3 });
  assert.deepEqual(lines, [`Newest TestFlight build 946 was uploaded ${uploadedDaysAgo(3)} (3.0 days old).`]);
});

test('the watch fails when the newest build nears its 90-day expiry', async () => {
  const { call } = fakeAsc({ uploadedDate: uploadedDaysAgo(76), version: '900' });
  await assert.rejects(checkLatestBuild(call, { now, log: () => {} }), new RegExp(`TestFlight build 900 is more than ${TESTFLIGHT_ALERT_AGE_DAYS} days old`));
});

test('the watch fails without an app record or without a build', async () => {
  await assert.rejects(checkLatestBuild(fakeAsc({ apps: [] }).call, { now, log: () => {} }), /no App Store Connect app for chat\.bipe\.app/);
  const noBuild = async (method, path) => {
    if (path.startsWith('/v1/apps?')) return { data: [{ id: 'A1', attributes: { bundleId: 'chat.bipe.app' } }] };
    return { data: [] };
  };
  await assert.rejects(checkLatestBuild(noBuild, { now, log: () => {} }), /returned no newest build/);
});
