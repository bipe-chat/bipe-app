// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: APP-STORE-PERMISSION.md (AGPL section 7)
// Copyright 2026 Bipe contributors

// Tests for the phone launch gate (bipe-chat/bipe#601, ADR 0313). Run: node --test tools/*.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { blockingIssues, judgeGate, legalPages, BLOCKING_LABELS } from './launch-gate.mjs';

const response = (status, body) => ({ ok: status < 400, status, json: async () => body });

test('blocking issues asks for open issues with both labels and leaves pull requests out', async () => {
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(url);
    return response(200, [{ number: 1, title: 'iOS: a' }, { number: 2, title: 'pr', pull_request: {} }]);
  };
  assert.deepEqual(await blockingIssues('t', fetchImpl), [{ number: 1, title: 'iOS: a' }]);
  assert.match(urls[0], /state=open/);
  assert.match(urls[0], new RegExp(`labels=${encodeURIComponent(BLOCKING_LABELS.join(','))}`));
});

test('blocking issues fails on an API error', async () => {
  await assert.rejects(blockingIssues('t', async () => response(404, {})), /404/);
});

test('legal pages must answer 200', async () => {
  assert.deepEqual(await legalPages(async () => response(200, null), ['https://a/']), []);
  assert.deepEqual(await legalPages(async () => response(404, null), ['https://a/']), ['https://a/ answers 404']);
  assert.match((await legalPages(async () => { throw new Error('down'); }, ['https://a/']))[0], /does not answer/);
});

test('the gate holds only with no blocker, live pages and an invite code', () => {
  assert.deepEqual(judgeGate({ issues: [], pages: [], inviteCode: 'X' }), { ok: true, reasons: [] });
  const v = judgeGate({ issues: [{ number: 7, title: 'Android: b' }], pages: ['https://a/ answers 500'], inviteCode: ' ' });
  assert.equal(v.ok, false);
  assert.equal(v.reasons.length, 3);
  assert.match(v.reasons[0], /#7/);
  assert.equal(judgeGate({ issues: new Error('401'), pages: [], inviteCode: 'X' }).ok, false);
});
