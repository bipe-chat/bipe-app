// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: APP-STORE-PERMISSION.md (AGPL section 7)
// Copyright 2026 Bipe contributors

// Tests for the release green check (bipe-chat/bipe#1628). Run: node --test tools/*.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { judgeChecks, REQUIRED_CHECKS } from './check-release-green.mjs';

const run = (over) => ({
  name: 'ios',
  status: 'completed',
  conclusion: 'success',
  started_at: '2026-12-01T10:00:00Z',
  ...over,
});

// One finished, successful run of every required check.
const allGreen = (over) => REQUIRED_CHECKS.map((name) => run({ name, ...over }));

test('every required check finished with success is green', () => {
  assert.equal(judgeChecks({ check_runs: allGreen() }).ok, true);
});

test('one failed check is not green, and the reason names it', () => {
  const verdict = judgeChecks({ check_runs: allGreen().map((r) => (r.name === 'android' ? { ...r, conclusion: 'failure' } : r)) });
  assert.equal(verdict.ok, false);
  assert.equal(verdict.reason, '"android" concluded failure');
});

test('a check still running is not green', () => {
  const verdict = judgeChecks({ check_runs: allGreen().map((r) => (r.name === 'ios' ? { ...r, status: 'in_progress', conclusion: null } : r)) });
  assert.equal(verdict.ok, false);
  assert.equal(verdict.reason, '"ios" is still in_progress');
});

test('a commit a required check has not reported on is not green', () => {
  assert.equal(judgeChecks({ check_runs: [] }).ok, false);
  assert.equal(judgeChecks({ check_runs: allGreen().filter((r) => r.name !== 'similarity') }).ok, false);
  assert.equal(judgeChecks({}).ok, false);
  assert.equal(judgeChecks({ check_runs: allGreen().filter((r) => r.name !== 'similarity') }).reason, '"similarity" has not reported on this commit');
});

test('a green check on another name does not stand in for a required one', () => {
  const verdict = judgeChecks({ check_runs: [...allGreen().filter((r) => r.name !== 'licences'), run({ name: 'check' })] });
  assert.equal(verdict.ok, false);
  assert.equal(verdict.reason, '"licences" has not reported on this commit');
});

test('the newest run of a check wins', () => {
  const pair = (first, second) => [...allGreen().filter((r) => r.name !== 'ios'), run({ conclusion: first }), run({ conclusion: second, started_at: '2026-12-01T10:05:00Z' })];
  assert.equal(judgeChecks({ check_runs: pair('failure', 'success') }).ok, true);
  assert.equal(judgeChecks({ check_runs: pair('success', 'failure') }).ok, false);
});

test('a smaller set of names is judged the same way', () => {
  assert.equal(judgeChecks({ check_runs: [run({ name: 'ios' })] }, ['ios']).ok, true);
  assert.equal(judgeChecks({ check_runs: [run({ name: 'ios' })] }, ['ios', 'android']).ok, false);
});

test('the command exits 0 on a green commit, 1 on a red one and 2 without a sha', () => {
  // A stand-in `gh` that answers with the fixture named by $FIXTURE.
  const dir = mkdtempSync(join(tmpdir(), 'release-green-'));
  const gh = join(dir, 'gh');
  writeFileSync(gh, '#!/bin/sh\nprintf "%s\\n" "$FIXTURE"\n');
  chmodSync(gh, 0o755);
  const script = fileURLToPath(new URL('./check-release-green.mjs', import.meta.url));
  const exec = (args, fixture) => {
    try {
      execFileSync('node', [script, ...args], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, FIXTURE: fixture }, encoding: 'utf8', stdio: 'pipe' });
      return 0;
    } catch (error) {
      return error.status;
    }
  };
  const lines = (runs) => runs.map((r) => JSON.stringify(r)).join('\n');
  assert.equal(exec(['abc1234'], lines(allGreen())), 0);
  assert.equal(exec(['abc1234'], lines(allGreen().map((r) => ({ ...r, conclusion: 'cancelled' })))), 1);
  assert.equal(exec([], lines(allGreen())), 2);
});
