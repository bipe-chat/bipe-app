// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: APP-STORE-PERMISSION.md (AGPL section 7)
// Copyright 2026 Bipe contributors

// Is this commit one to ship? store-release.yml asks before it builds and release.yml asks before it pushes the
// tag (house versioning standard, bipe-chat/bipe#1628 step 2). A red commit on main has produced no tester build,
// so it must not reach the stores or a release tag either.
//
//   node tools/check-release-green.mjs <sha>      exit 0 green, 1 not green, 2 no sha
//
// Reads `gh api repos/bipe-chat/bipe-app/commits/<sha>/check-runs`. Ported from Starlings
// starlings/scripts/check-release-green.mjs: the same judge, with every required check named instead of one.
// Node built-ins only.
import { execFileSync } from 'node:child_process';
import { isMain } from './lib.mjs';

export const REPO = 'bipe-chat/bipe-app';
// The two builds of testflight.yml on main, and the licence checks that run on main. `provenance` and
// `ios (required)` are pull request checks: they never report on a main commit.
export const REQUIRED_CHECKS = ['ios', 'android', 'tool-tests', 'deny-list', 'licences', 'headers', 'strings', 'similarity', 'sdk-version'];

/**
 * Judge a check-runs payload. `ok` only when the newest run of every required check is present, finished and
 * concluded `success`. A missing or running check is not a pass.
 */
export function judgeChecks(payload, names = REQUIRED_CHECKS) {
  const runs = Array.isArray(payload?.check_runs) ? payload.check_runs : [];
  const failed = [];
  for (const name of names) {
    const matches = runs.filter((run) => run?.name === name);
    if (matches.length === 0) {
      failed.push(`"${name}" has not reported on this commit`);
      continue;
    }
    // The newest run of a check wins: a re-run that passed supersedes a failure.
    const latest = matches.reduce((best, run) => (Date.parse(run.started_at ?? 0) >= Date.parse(best.started_at ?? 0) ? run : best));
    if (latest.status !== 'completed') failed.push(`"${name}" is still ${latest.status ?? 'running'}`);
    else if (latest.conclusion !== 'success') failed.push(`"${name}" concluded ${latest.conclusion ?? 'with no result'}`);
  }
  return failed.length
    ? { ok: false, reason: failed.join('; ') }
    : { ok: true, reason: `${names.length} required checks concluded success` };
}

function fetchChecks(sha) {
  const raw = execFileSync(
    'gh',
    ['api', `repos/${REPO}/commits/${sha}/check-runs`, '--paginate', '--jq', '.check_runs[]'],
    { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 },
  );
  return { check_runs: raw.split('\n').filter(Boolean).map((line) => JSON.parse(line)) };
}

function main() {
  const sha = process.argv[2];
  if (!sha) {
    console.error('usage: check-release-green.mjs <sha>');
    process.exitCode = 2;
    return;
  }
  let verdict;
  try {
    verdict = judgeChecks(fetchChecks(sha));
  } catch (error) {
    verdict = { ok: false, reason: `could not read the checks: ${error instanceof Error ? error.message : error}` };
  }
  console.log(verdict.ok ? `green: ${verdict.reason}` : `not green: ${verdict.reason}`);
  process.exitCode = verdict.ok ? 0 : 1;
}

if (isMain(import.meta.url)) main();
