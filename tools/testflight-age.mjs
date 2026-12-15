// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: APP-STORE-PERMISSION.md (AGPL section 7)
// Copyright 2026 Bipe contributors

// TestFlight build age watch (house store standard §9, bipe-chat/bipe#1630). Ported from Starlings
// starlings/scripts/check-testflight-age.mjs (commit 195fac3aa, Functional Source License 1.1): the age
// functions and the 75-day threshold are the same, the App Store Connect calls go through asc.mjs.
// TestFlight builds expire 90 days after upload. The weekly run fails when the newest build of the app is
// older than 75 days, and GitHub mails mz (alerts standard §4).
// Usage: [BIPE_ID_SET=store] node tools/testflight-age.mjs
// Environment: ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_PATH (path of the .p8 key). Node built-ins only.

import { client, findApp, STORE } from './asc.mjs';
import { isMain } from './lib.mjs';

export const TESTFLIGHT_ALERT_AGE_DAYS = 75;
const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;

export function ageInDays(uploadedDate, now = Date.now()) {
  const uploadedAt = typeof uploadedDate === 'number' ? uploadedDate : Date.parse(uploadedDate);
  if (!Number.isFinite(uploadedAt)) throw new Error('The newest build has an invalid uploadedDate.');
  if (!Number.isFinite(now)) throw new Error('The current time is invalid.');
  return (now - uploadedAt) / MILLISECONDS_PER_DAY;
}

export function needsExpiryAlert(uploadedDate, now = Date.now()) {
  return ageInDays(uploadedDate, now) > TESTFLIGHT_ALERT_AGE_DAYS;
}

// Reads the newest build of the app, prints its age and throws when it passes the threshold.
export async function checkLatestBuild(call, { set = STORE, now = Date.now(), log = console.log } = {}) {
  const app = await findApp(call, set);
  if (!app) throw new Error(`no App Store Connect app for ${set.appId}`);
  const build = (await call('GET', `/v1/builds?filter[app]=${app.id}&sort=-uploadedDate&limit=1`)).data[0] ?? null;
  const uploadedDate = build?.attributes?.uploadedDate;
  if (!uploadedDate) throw new Error('App Store Connect returned no newest build for this app.');
  const age = ageInDays(uploadedDate, now);
  log(`Newest TestFlight build ${build.attributes.version} was uploaded ${uploadedDate} (${age.toFixed(1)} days old).`);
  if (needsExpiryAlert(uploadedDate, now)) {
    throw new Error(`TestFlight build ${build.attributes.version} is more than ${TESTFLIGHT_ALERT_AGE_DAYS} days old and is nearing its 90-day expiry.`);
  }
  return { build: build.attributes.version, uploadedDate, age };
}

if (isMain(import.meta.url)) {
  checkLatestBuild(client()).catch((err) => {
    console.error(`::error::${err.message}`);
    process.exit(1);
  });
}
