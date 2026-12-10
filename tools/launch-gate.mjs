// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: APP-STORE-PERMISSION.md (AGPL section 7)
// Copyright 2026 Bipe contributors

// Phone launch gate of the store release (bipe-chat/bipe#601, ADR 0313 in bipe-chat/bipe). The store release
// runs only when all of these hold:
//   1. No open issue in bipe-chat/bipe has both labels `priority:p1` and `phone`.
//   2. The privacy policy and the terms answer 200 on bipe.chat.
//   3. The reviewer invite code is set (REVIEW_INVITE_CODE). The script never prints it.
//
//   node tools/launch-gate.mjs        exit 0 when the gate holds, 1 when it does not, and the reasons
//
// Environment: BIPE_ISSUES_TOKEN (a token that reads the issues of the private repo bipe-chat/bipe; store-release.yml
// gets it from the secret of the same name), else GH_TOKEN, else `gh auth token` on a developer machine.
// REVIEW_INVITE_CODE. Node built-ins only.
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { isMain } from './lib.mjs';

export const TRACKER = 'bipe-chat/bipe';
export const BLOCKING_LABELS = ['priority:p1', 'phone'];
export const LEGAL_PAGES = ['https://bipe.chat/privacidade/', 'https://bipe.chat/termos/'];

/** The open issues that carry every blocking label. Pull requests are left out. */
export async function blockingIssues(token, fetchImpl = fetch) {
  const out = [];
  for (let page = 1; page < 20; page += 1) {
    const url = `https://api.github.com/repos/${TRACKER}/issues?state=open&labels=${encodeURIComponent(BLOCKING_LABELS.join(','))}&per_page=100&page=${page}`;
    const res = await fetchImpl(url, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'bipe-launch-gate' } });
    if (!res.ok) throw new Error(`GET issues of ${TRACKER} failed: ${res.status}`);
    const rows = await res.json();
    out.push(...rows.filter((r) => !r.pull_request).map((r) => ({ number: r.number, title: r.title })));
    if (rows.length < 100) break;
  }
  return out;
}

/** Each legal page must answer 200 after redirects. */
export async function legalPages(fetchImpl = fetch, pages = LEGAL_PAGES) {
  const failed = [];
  for (const url of pages) {
    try {
      const res = await fetchImpl(url, { redirect: 'follow' });
      if (res.status !== 200) failed.push(`${url} answers ${res.status}`);
    } catch (err) {
      failed.push(`${url} does not answer (${err.message})`);
    }
  }
  return failed;
}

/** The verdict from the three checks. `issues` is a list, or an Error when the tracker could not be read. */
export function judgeGate({ issues, pages, inviteCode }) {
  const reasons = [];
  if (issues instanceof Error) reasons.push(`the tracker could not be read: ${issues.message}`);
  else for (const i of issues) reasons.push(`open p1 phone issue ${TRACKER}#${i.number}: ${i.title}`);
  reasons.push(...pages);
  if (!inviteCode || !String(inviteCode).trim()) reasons.push('REVIEW_INVITE_CODE is not set');
  return { ok: reasons.length === 0, reasons };
}

function token(env) {
  if (env.BIPE_ISSUES_TOKEN) return env.BIPE_ISSUES_TOKEN;
  if (env.GH_TOKEN) return env.GH_TOKEN;
  try {
    return execFileSync('gh', ['auth', 'token'], { encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
}

async function main(env = process.env) {
  const t = token(env);
  let issues;
  try {
    if (!t) throw new Error('no token: set BIPE_ISSUES_TOKEN');
    issues = await blockingIssues(t);
  } catch (err) {
    issues = err;
  }
  const verdict = judgeGate({ issues, pages: await legalPages(), inviteCode: env.REVIEW_INVITE_CODE });
  const lines = [
    `## Phone launch gate (bipe-chat/bipe#601): ${verdict.ok ? 'holds' : 'does not hold'}`,
    '',
    ...(verdict.ok ? ['No open p1 phone issue, the legal pages are live, the reviewer invite code is set.'] : verdict.reasons.map((r) => `- ${r}`)),
  ];
  console.log(lines.join('\n'));
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
  return verdict.ok ? 0 : 1;
}

if (isMain(import.meta.url)) {
  main().then(
    (code) => process.exit(code),
    (err) => {
      console.error(`::error::${err.message}`);
      process.exit(1);
    },
  );
}
