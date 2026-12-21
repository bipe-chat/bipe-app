// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: APP-STORE-PERMISSION.md (AGPL section 7)
// Copyright 2026 Bipe contributors

// App Store Connect API steps of the tester builds (bipe-chat/bipe#575, ADR 0178, ADR 0294).
// Node built-ins only. Request shapes: Apple's App Store Connect API reference.
// Usage:
//   node tools/asc.mjs prepare           Checks the bundle IDs (registers them for a set that CI
//                                        manages) and the app record.
//   node tools/asc.mjs distribute <n>    Waits until build <n> is processed and adds
//                                        it to the internal testing group.
//   node tools/asc.mjs signing <serial>  Makes the App Store and ad hoc profiles of the
//                                        three bundle IDs for the distribution certificate
//                                        with this serial, installs them and writes the
//                                        export options (bipe-chat/bipe#585).
//   node tools/asc.mjs external <n>      Reports external testing; with BIPE_EXTERNAL_TESTING=true
//                                        adds build <n> to the external group and submits it to
//                                        beta review (bipe-chat/bipe#658). The build's "What to Test"
//                                        then comes from the changelog (house store standard §5,
//                                        bipe-chat/bipe#1630).
//   node tools/asc.mjs certificates      Lists the team's development certificates. Never
//                                        revokes one.
//   node tools/asc.mjs store-ids [<n>]   Read only (bipe-chat/bipe#602, #604): the bundle IDs
//                                        of the fork's store app (chat.bipe.app and its
//                                        extensions) with their capabilities, its App Store
//                                        Connect record, its last build number and version.
//                                        With <n>: fails unless build <n> is higher.
//   node tools/asc.mjs accessibility [--dry-run] [--publish] [<appstore.md>]
//                                        Accessibility Nutrition Labels (bipe-chat/bipe#503) from the
//                                        ## Accessibility table of bipe-shared product/appstore.md
//                                        (default ../bipe-shared/product/appstore.md). --dry-run prints
//                                        the declaration and needs no key. Else it writes the iPhone
//                                        declaration of the ID set's app as a draft; only --publish shows
//                                        it on the App Store page (after the hand test, bipe-chat/bipe#505).
//   node tools/asc.mjs appstore <n> [--submit]
//                                        The App Store page of version <n>'s version from bipe-shared
//                                        product/appstore.md and the bipe-web iPhone store images, build <n>
//                                        attached, review details with the reviewer invite code; --submit sends
//                                        it to App Review (tools/asc-appstore.mjs, ADR 0313). Environment:
//                                        BIPE_SHARED, STORE_IMAGES, REVIEW_INVITE_CODE.
//   node tools/asc.mjs privacy [<appstore.md>]
//                                        Prints the ## App Privacy answers of bipe-shared
//                                        product/appstore.md (default ../bipe-shared/product/appstore.md).
//                                        The API has no route for them: MZ enters them by hand
//                                        (bipe-chat/bipe#1630). Needs no key.
// Environment: ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_PATH (path of the .p8 key). BIPE_ID_SET picks the
// ID set; the default is store, the release app chat.bipe.app (record "Bipe", ADR 0178). On the store
// and beta sets the script never registers a bundle ID, never changes a capability and never creates
// an app record. The script never creates an app record on any set.
// The script never prints the key or the token.

import { execFileSync } from 'node:child_process';
import { createPrivateKey, sign } from 'node:crypto';
import { readFileSync, appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isMain, REPO_ROOT } from './lib.mjs';
import { unreleasedUpdates } from './changelog.mjs';
import { splitBody } from '../vendor/factory/changelog.mjs';

export const API = 'https://api.appstoreconnect.apple.com';
export const INTERNAL_GROUP = 'Bipe team';
export const TEAM_ID = '992N457T8D';
export const PROFILE_TYPES = { appstore: 'IOS_APP_STORE', adhoc: 'IOS_APP_ADHOC' };

// ID sets (bipe-chat/bipe#602, ios/project.yml BIPE_APP_ID). store: the release app chat.bipe.app (ADR 0061,
// ADR 0178), which every build uses (ADR 0294). testflight.yml uploads every main build to it. Its bundle IDs, capabilities and app group group.chat.bipe were set up by hand (bipe-chat/bipe#530):
// CI reads them and never changes them. Its extension IDs are .nse and .shareextension (BIPE_SHARE_ID_SUFFIX).
export const STORE = {
  name: 'store', appId: 'chat.bipe.app', appName: 'Bipe', profilePrefix: 'Bipe CI', manage: false,
  kinds: Object.keys(PROFILE_TYPES),
  bundleIds: [
    { identifier: 'chat.bipe.app', name: 'Bipe' },
    { identifier: 'chat.bipe.app.nse', name: 'Bipe NSE' },
    { identifier: 'chat.bipe.app.shareextension', name: 'Bipe Share' },
  ],
};
// beta: the fork's TestFlight app "Bipe Chat" (chat.bipe.app.dev, group.chat.bipe.dev). Build 186 of the own
// client went there (ADR 0177); since ADR 0178 the own client ships to chat.bipe.app and the fork's testers move
// by hand. Kept as a read-only source of beta information (BETA_SOURCES). Never changed.
export const BETA = {
  name: 'beta', appId: 'chat.bipe.app.dev', appName: 'Bipe Chat', profilePrefix: 'Bipe Chat CI', manage: false,
  kinds: Object.keys(PROFILE_TYPES),
  bundleIds: [
    { identifier: 'chat.bipe.app.dev', name: 'Bipe Chat' },
    { identifier: 'chat.bipe.app.dev.nse', name: 'Bipe Chat NSE' },
    { identifier: 'chat.bipe.app.dev.shareextension', name: 'Bipe Chat Share' },
  ],
};
// bench: the phone bench of bipe-core (bipe-chat/bipe#1277 item 5, core/release/ios/bench). One bundle ID with no
// capabilities and no app record; ad hoc profile only, for the devices registered in the team.
export const BENCH = {
  name: 'bench', appId: 'chat.bipe.core.bench', appName: 'Bipe Core Bench', profilePrefix: 'Bipe Core Bench CI', manage: true,
  kinds: ['adhoc'],
  bundleIds: [{ identifier: 'chat.bipe.core.bench', name: 'Bipe Core Bench' }],
};
export function idSet(name = 'store') {
  if (name === 'bench') return BENCH;
  if (name === 'beta') return BETA;
  if (name === 'store') return STORE;
  throw new Error(`unknown ID set ${name} (store, beta or bench)`);
}
// The build setting of each target's profile, by position: app, NSE, share (ios/project.yml).
const PROFILE_SETTING_ORDER = ['BIPE_CI_PROFILE_APP', 'BIPE_CI_PROFILE_NSE', 'BIPE_CI_PROFILE_SHARE'];

const b64url = (buf) => Buffer.from(buf).toString('base64url');

// ES256 token, valid 20 minutes (Apple's maximum).
export function token({ keyId, issuerId, key, now = Math.floor(Date.now() / 1000) }) {
  const header = b64url(JSON.stringify({ alg: 'ES256', kid: keyId, typ: 'JWT' }));
  const payload = b64url(JSON.stringify({ iss: issuerId, iat: now, exp: now + 1200, aud: 'appstoreconnect-v1' }));
  const input = `${header}.${payload}`;
  const sig = sign('sha256', Buffer.from(input), { key: createPrivateKey(key), dsaEncoding: 'ieee-p1363' });
  return `${input}.${b64url(sig)}`;
}

const RETRY_DELAYS = [15_000, 30_000, 60_000, 120_000];

export function client(env = process.env) {
  for (const name of ['ASC_KEY_ID', 'ASC_ISSUER_ID', 'ASC_KEY_PATH']) {
    if (!env[name]) throw new Error(`${name} is not set`);
  }
  const key = readFileSync(env.ASC_KEY_PATH, 'utf8');
  let jwt = null;
  let jwtAt = 0;
  return async function call(method, path, body) {
    const now = Math.floor(Date.now() / 1000);
    if (!jwt || now - jwtAt > 900) {
      jwt = token({ keyId: env.ASC_KEY_ID, issuerId: env.ASC_ISSUER_ID, key, now });
      jwtAt = now;
    }
    // Apple's API sometimes answers 500 or 503 (testflight runs of 3 Nov 2026 stopped on GET /v1/builds).
    // Try a 5xx again up to 4 times, 15 s, 30 s, 60 s and 120 s apart.
    let res;
    for (let attempt = 0; ; attempt += 1) {
      res = await fetch(`${API}${path}`, {
        method,
        headers: { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (res.status < 500 || attempt >= RETRY_DELAYS.length) break;
      console.warn(`${method} ${path.split('?')[0]}: ${res.status}, trying again in ${RETRY_DELAYS[attempt] / 1000} s`);
      await new Promise((done) => setTimeout(done, RETRY_DELAYS[attempt]));
    }
    const text = await res.text();
    const json = text ? JSON.parse(text) : {};
    if (!res.ok) {
      // A 409 on reviewSubmissionItems names its reasons in meta.associatedErrors, keyed by resource path.
      const reasons = (e) => Object.values(e.meta?.associatedErrors ?? {}).flat().map((a) => `${a.code}: ${a.detail ?? a.title}`);
      const detail = (json.errors ?? [])
        .map((e) => [`${e.status} ${e.code}: ${e.detail ?? e.title}`, ...reasons(e)].join(' | '))
        .join('; ');
      const err = new Error(`${method} ${path.split('?')[0]} failed: ${res.status} ${detail}`);
      err.status = res.status;
      throw err;
    }
    return json;
  };
}

// Accessibility Nutrition Labels (bipe-chat/bipe#503): Apple's label name in appstore.md to the attribute of
// accessibilityDeclarations (App Store Connect API, "Configuring accessibility declarations for your app").
export const ACCESSIBILITY_FIELDS = {
  'VoiceOver': 'supportsVoiceover',
  'Voice Control': 'supportsVoiceControl',
  'Larger Text': 'supportsLargerText',
  'Dark Interface': 'supportsDarkInterface',
  'Differentiate Without Color Alone': 'supportsDifferentiateWithoutColorAlone',
  'Sufficient Contrast': 'supportsSufficientContrast',
  'Reduced Motion': 'supportsReducedMotion',
  'Captions': 'supportsCaptions',
  'Audio Descriptions': 'supportsAudioDescriptions',
};

/** The iPhone declaration from the ## Accessibility table of appstore.md. Fails on a missing, unknown or unclear row. */
export function accessibilityPlan(markdown) {
  const start = markdown.indexOf('\n## Accessibility\n');
  if (start < 0) throw new Error('appstore.md has no ## Accessibility section');
  const end = markdown.indexOf('\n## ', start + 1);
  const section = markdown.slice(start, end < 0 ? undefined : end);
  const rows = section.split('\n').filter((l) => /^\|.*\|$/.test(l.trim())).map((l) => l.trim().slice(1, -1).split('|').map((c) => c.trim()));
  const [head, , ...data] = rows;
  const column = head?.indexOf('iPhone') ?? -1;
  if (column < 0) throw new Error('## Accessibility has no iPhone column');
  const attributes = { deviceFamily: 'IPHONE' };
  for (const cells of data) {
    const field = ACCESSIBILITY_FIELDS[cells[0]];
    if (!field) throw new Error(`## Accessibility: unknown label ${cells[0]}`);
    if (!['yes', 'no'].includes(cells[column])) throw new Error(`## Accessibility: ${cells[0]} is ${cells[column]}, not yes or no`);
    attributes[field] = cells[column] === 'yes';
  }
  const missing = Object.entries(ACCESSIBILITY_FIELDS).filter(([, field]) => !(field in attributes)).map(([name]) => name);
  if (missing.length) throw new Error(`## Accessibility: missing ${missing.join(', ')}`);
  return attributes;
}

/**
 * Writes the iPhone declaration: changes the draft when there is one, else creates one. Publishes only with
 * publish (a store label is a public claim; Apple asks for it after testing the common tasks).
 */
export async function accessibility(call, attributes, { set = STORE, publish = false } = {}) {
  const app = await findApp(call, set);
  if (!app) throw new Error(`no App Store Connect record for ${set.appId}`);
  const list = await call('GET', `/v1/apps/${app.id}/accessibilityDeclarations`);
  const declarations = (list.data ?? []).filter((d) => d.attributes?.deviceFamily === attributes.deviceFamily);
  const draft = declarations.find((d) => d.attributes?.state === 'DRAFT');
  const { deviceFamily, ...supports } = attributes;
  let id;
  if (draft) {
    await call('PATCH', `/v1/accessibilityDeclarations/${draft.id}`, { data: { type: 'accessibilityDeclarations', id: draft.id, attributes: supports } });
    id = draft.id;
  } else {
    const created = await call('POST', '/v1/accessibilityDeclarations', {
      data: { type: 'accessibilityDeclarations', attributes, relationships: { app: { data: { type: 'apps', id: app.id } } } },
    });
    id = created.data.id;
  }
  if (publish) {
    await call('PATCH', `/v1/accessibilityDeclarations/${id}`, { data: { type: 'accessibilityDeclarations', id, attributes: { publish: true } } });
  }
  return { id, published: publish };
}

// The API filters match by prefix, so pick the exact identifier.
export const exact = (rows, field, value) => rows.find((r) => r.attributes?.[field] === value) ?? null;

async function ensureBundleId(call, { identifier, name }, set = STORE) {
  const list = await call('GET', `/v1/bundleIds?filter[identifier]=${encodeURIComponent(identifier)}&limit=200`);
  let row = exact(list.data, 'identifier', identifier);
  if (row) {
    console.log(`bundle ID ${identifier}: exists`);
  } else if (!set.manage) {
    throw new Error(`no bundle ID ${identifier} in team ${TEAM_ID}: check the store IDs (node tools/asc.mjs store-ids)`);
  } else {
    const made = await call('POST', '/v1/bundleIds', {
      data: { type: 'bundleIds', attributes: { identifier, name, platform: 'IOS' } },
    });
    row = made.data;
    console.log(`bundle ID ${identifier}: registered`);
  }
  return row;
}

export async function findApp(call, set = STORE) {
  const list = await call('GET', `/v1/apps?filter[bundleId]=${set.appId}`);
  return exact(list.data, 'bundleId', set.appId);
}

// The API cannot make an app record or an app group: both are made once by hand.
// optional (BIPE_RECORD_OPTIONAL=true, testflight.yml): a missing record skips the TestFlight steps with a
// warning in the log and the job summary, instead of failing the run.
export async function prepare(call, set = STORE, { optional = false, summary = process.env.GITHUB_STEP_SUMMARY } = {}) {
  for (const b of set.bundleIds) await ensureBundleId(call, b, set);
  const app = await findApp(call, set);
  if (!app && optional) {
    const line = `No App Store Connect record for ${set.appId}: TestFlight is skipped. The API cannot make one. Make it once in App Store Connect: Apps, +, New App, iOS, bundle ID ${set.appId}, primary language Portuguese (Brazil).`;
    console.error(`::warning::${line}`);
    if (summary) appendFileSync(summary, `## TestFlight skipped\n\n${line}\n`);
    return null;
  }
  if (!app) throw new Error(`no App Store Connect app for ${set.appId}`);
  console.log(`app ${set.appName}: ${app.id}`);
  return app;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function distribute(call, buildNumber, { timeoutMs = 60 * 60 * 1000, pollMs = 30 * 1000, set = STORE } = {}) {
  const app = await findApp(call, set);
  if (!app) throw new Error(`no app record for ${set.appId}`);
  const deadline = Date.now() + timeoutMs;
  let build = null;
  for (;;) {
    const list = await call('GET', `/v1/builds?filter[app]=${app.id}&filter[version]=${buildNumber}&limit=10`);
    build = list.data[0] ?? null;
    const state = build?.attributes.processingState ?? 'NOT_YET_VISIBLE';
    console.log(`build ${buildNumber}: ${state}`);
    if (state === 'VALID') break;
    if (state === 'FAILED' || state === 'INVALID') throw new Error(`build ${buildNumber} is ${state}`);
    if (Date.now() > deadline) throw new Error(`build ${buildNumber} not processed in time`);
    await sleep(pollMs);
  }

  const groups = await call('GET', `/v1/apps/${app.id}/betaGroups?limit=200`);
  let group = groups.data.find((g) => g.attributes.isInternalGroup) ?? null;
  if (!group) {
    const made = await call('POST', '/v1/betaGroups', {
      data: {
        type: 'betaGroups',
        attributes: { name: INTERNAL_GROUP, isInternalGroup: true, hasAccessToAllBuilds: true },
        relationships: { app: { data: { type: 'apps', id: app.id } } },
      },
    });
    group = made.data;
    console.log(`internal group ${INTERNAL_GROUP}: created`);
  }
  if (group.attributes.hasAccessToAllBuilds) {
    console.log(`internal group ${group.attributes.name}: gets every build`);
  } else {
    await call('POST', `/v1/betaGroups/${group.id}/relationships/builds`, {
      data: [{ type: 'builds', id: build.id }],
    });
    console.log(`internal group ${group.attributes.name}: build ${buildNumber} added`);
  }
  // A build that stays in the internal group keeps the fixed line (house store standard §5, bipe-chat/bipe#1630).
  // App Store Connect makes an empty pt-BR localization for every build, so the line also fills an empty text.
  // external() replaces it with the changelog notes when the build goes to the external group.
  try {
    const bl = (await call('GET', `/v1/builds/${build.id}/betaBuildLocalizations?limit=50`)).data.find((l) => l.attributes.locale === BETA_LOCALE);
    if (!bl) {
      await call('POST', '/v1/betaBuildLocalizations', {
        data: { type: 'betaBuildLocalizations', attributes: { locale: BETA_LOCALE, whatsNew: BETA_TEXT.whatToTest }, relationships: { build: { data: { type: 'builds', id: build.id } } } },
      });
      console.log(`What to Test for build ${buildNumber}: fixed line`);
    } else if (empty(bl.attributes.whatsNew)) {
      await call('PATCH', `/v1/betaBuildLocalizations/${bl.id}`, { data: { type: 'betaBuildLocalizations', id: bl.id, attributes: { whatsNew: BETA_TEXT.whatToTest } } });
      console.log(`What to Test for build ${buildNumber}: empty text set to the fixed line`);
    }
  } catch (err) {
    console.error(`::warning::What to Test for build ${buildNumber} not set: ${err.message}`);
  }
  return { app, build, group };
}

// Serials compare as hex numbers: the API and openssl may differ in case and leading zeros.
export const sameSerial = (a, b) =>
  String(a ?? '').toUpperCase().replace(/^0+/, '') === String(b ?? '').toUpperCase().replace(/^0+/, '') && !!a;

export const profileName = (kind, identifier, set = STORE) =>
  `${set.profilePrefix} ${kind === 'adhoc' ? 'Ad Hoc' : 'App Store'} ${identifier}`;

// The distribution certificate whose key the runner holds. The CI never makes a certificate:
// each new one counts against the team's limit (bipe-chat/bipe#585).
export async function findCertificate(call, serial) {
  const list = await call('GET', '/v1/certificates?filter[certificateType]=DISTRIBUTION,IOS_DISTRIBUTION&limit=200');
  const cert = list.data.find((c) => sameSerial(c.attributes.serialNumber, serial)) ?? null;
  if (!cert) throw new Error(`no distribution certificate with serial ${serial} in team ${TEAM_ID}`);
  return cert;
}

// Makes the profile again on every run, so it carries the current devices and capabilities.
// Only profiles with the CI's own names are deleted.
export async function makeProfile(call, { kind, bundleId, certificate, devices, set = STORE }) {
  const name = profileName(kind, bundleId.attributes.identifier, set);
  const old = await call('GET', `/v1/profiles?filter[name]=${encodeURIComponent(name)}&limit=200`);
  for (const row of old.data.filter((r) => r.attributes?.name === name)) {
    await call('DELETE', `/v1/profiles/${row.id}`);
  }
  const relationships = {
    bundleId: { data: { type: 'bundleIds', id: bundleId.id } },
    certificates: { data: [{ type: 'certificates', id: certificate.id }] },
  };
  if (kind === 'adhoc') relationships.devices = { data: devices.map((d) => ({ type: 'devices', id: d.id })) };
  const made = await call('POST', '/v1/profiles', {
    data: { type: 'profiles', attributes: { name, profileType: PROFILE_TYPES[kind] }, relationships },
  });
  console.log(`profile ${name}: made`);
  return made.data;
}

const xml = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Export options for xcodebuild -exportArchive: manual signing with the CI profiles.
export function exportOptions(kind, teamId = TEAM_ID, set = STORE) {
  const entries = [
    ['method', kind === 'adhoc' ? 'release-testing' : 'app-store-connect'],
    ['destination', kind === 'adhoc' ? 'export' : 'upload'],
    ['teamID', teamId],
    ['signingStyle', 'manual'],
    ['signingCertificate', 'Apple Distribution'],
  ];
  const tail = kind === 'adhoc'
    ? '  <key>thinning</key><string>&lt;none&gt;</string>\n'
    : '  <key>manageAppVersionAndBuildNumber</key><false/>\n  <key>uploadSymbols</key><true/>\n';
  const profiles = set.bundleIds.map(({ identifier }) =>
    `    <key>${xml(identifier)}</key><string>${xml(profileName(kind, identifier, set))}</string>\n`).join('');
  return '<?xml version="1.0" encoding="UTF-8"?>\n'
    + '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n'
    + '<plist version="1.0"><dict>\n'
    + entries.map(([k, v]) => `  <key>${k}</key><string>${xml(v)}</string>\n`).join('')
    + `  <key>provisioningProfiles</key><dict>\n${profiles}  </dict>\n`
    + tail
    + '</dict></plist>\n';
}

// Profiles go where Xcode 16 and later look, and where older tools look.
function installProfile(home, profile) {
  const body = Buffer.from(profile.attributes.profileContent, 'base64');
  for (const dir of ['Library/Developer/Xcode/UserData/Provisioning Profiles', 'Library/MobileDevice/Provisioning Profiles']) {
    mkdirSync(join(home, dir), { recursive: true });
    writeFileSync(join(home, dir, `${profile.attributes.uuid}.mobileprovision`), body);
  }
}

// The device classes an iOS ad hoc profile accepts (App Store Connect API 4.6.1, Device.attributes.deviceClass).
// The devices list has no filter[deviceClass], and one device of another class makes the whole POST /v1/profiles
// fail with 409 "Invalid deviceClass for profile type" (main build 945, 3 December 2026, bipe-chat/bipe#1653).
const ADHOC_DEVICE_CLASSES = ['IPHONE', 'IPAD', 'IPOD'];

export async function signing(call, serial, { home = process.env.HOME, outDir = process.env.RUNNER_TEMP, env = process.env, set = STORE } = {}) {
  const certificate = await findCertificate(call, serial);
  console.log(`certificate ${certificate.attributes.name ?? certificate.attributes.displayName}: expires ${certificate.attributes.expirationDate}`);
  let devices = [];
  if (set.kinds.includes('adhoc')) {
    const enabled = (await call('GET', '/v1/devices?filter[platform]=IOS&filter[status]=ENABLED&limit=200')).data;
    if (enabled.length === 0) throw new Error('no enabled iOS devices for the ad hoc profiles');
    devices = enabled.filter((d) => ADHOC_DEVICE_CLASSES.includes(d.attributes?.deviceClass));
    for (const d of enabled.filter((x) => !devices.includes(x))) {
      console.log(`ad hoc profiles: left out ${d.attributes?.name ?? 'unnamed device'} (class ${d.attributes?.deviceClass ?? 'unknown'})`);
    }
    if (devices.length === 0) throw new Error(`no enabled iOS device of a class an ad hoc profile accepts (${enabled.length} left out)`);
    console.log(`devices: ${devices.length}`);
  }
  for (const b of set.bundleIds) {
    const bundleId = await ensureBundleId(call, b, set);
    for (const kind of set.kinds) {
      installProfile(home, await makeProfile(call, { kind, bundleId, certificate, devices, set }));
    }
  }
  for (const kind of set.kinds) {
    writeFileSync(join(outDir, `${kind === 'adhoc' ? 'adhoc' : 'upload'}.plist`), exportOptions(kind, TEAM_ID, set));
  }
  // The archive signs with the App Store profiles; the exports sign again with their own. A set with no App
  // Store kind (bench) archives with its ad hoc profile.
  const archiveKind = set.kinds.includes('appstore') ? 'appstore' : set.kinds[0];
  if (env.GITHUB_ENV) {
    set.bundleIds.forEach(({ identifier }, i) => {
      appendFileSync(env.GITHUB_ENV, `${PROFILE_SETTING_ORDER[i]}=${profileName(archiveKind, identifier, set)}\n`);
    });
  }
}

// Report only, for MZ to revoke by hand (bipe-chat/bipe#585).
export async function certificates(call) {
  const list = await call('GET', '/v1/certificates?limit=200');
  const dev = list.data.filter((c) => ['DEVELOPMENT', 'IOS_DEVELOPMENT'].includes(c.attributes.certificateType));
  console.log(`development certificates: ${dev.length}`);
  for (const c of dev) {
    console.log(`- ${c.attributes.displayName ?? ''} | ${c.attributes.name ?? ''} | expires ${c.attributes.expirationDate} | serial ${c.attributes.serialNumber}`);
  }
  const byExpiry = {};
  for (const c of dev) {
    const day = String(c.attributes.expirationDate ?? '').slice(0, 10);
    byExpiry[day] = (byExpiry[day] ?? 0) + 1;
  }
  console.log(`by expiry day: ${JSON.stringify(byExpiry)}`);
  return dev;
}

// The fork's store app (ADR 0061). Its extension IDs must come from App Store Connect or MZ,
// never from the fork's project files (clean room, bipe-chat/bipe#602).
export const STORE_BUNDLE_ID = STORE.appId;

// Read only: GET requests, nothing registered or changed. The report goes to the log and the job summary.
export async function storeIds(call, { summary = process.env.GITHUB_STEP_SUMMARY } = {}) {
  const list = await call('GET', `/v1/bundleIds?filter[identifier]=${STORE_BUNDLE_ID}&limit=200`);
  // The filter matches by prefix, and other apps' IDs start with chat.bipe.app too: keep the store set's own IDs.
  const own = new Set(STORE.bundleIds.map((b) => b.identifier));
  const ids = list.data
    .filter((r) => own.has(r.attributes?.identifier))
    .sort((a, b) => a.attributes.identifier.localeCompare(b.attributes.identifier));
  const bundleIds = [];
  for (const row of ids) {
    const caps = await call('GET', `/v1/bundleIds/${row.id}/bundleIdCapabilities`);
    bundleIds.push({
      identifier: row.attributes.identifier,
      name: row.attributes.name,
      capabilities: caps.data.map((c) => c.attributes.capabilityType).sort(),
    });
  }
  const apps = await call('GET', `/v1/apps?filter[bundleId]=${STORE_BUNDLE_ID}`);
  const app = exact(apps.data, 'bundleId', STORE_BUNDLE_ID);
  let lastBuild = null;
  let versions = [];
  if (app) {
    const builds = await call('GET', `/v1/builds?filter[app]=${app.id}&sort=-uploadedDate&limit=200`);
    const numbers = builds.data.map((b) => b.attributes?.version).filter((v) => /^\d+$/.test(v ?? '')).map(Number);
    lastBuild = numbers.length ? Math.max(...numbers) : null;
    const v = await call('GET', `/v1/apps/${app.id}/appStoreVersions?limit=10`);
    versions = v.data.map((r) => `${r.attributes.versionString} (${r.attributes.appStoreState ?? r.attributes.appVersionState ?? 'unknown'})`);
  }
  const report = {
    bundleIds,
    app: app ? { id: app.id, name: app.attributes.name, sku: app.attributes.sku } : null,
    lastBuild,
    versions,
  };
  const lines = [
    `## Store IDs (${STORE_BUNDLE_ID})`,
    '',
    ...(bundleIds.length
      ? bundleIds.map((b) => `- \`${b.identifier}\` (${b.name}): ${b.capabilities.join(', ') || 'no capabilities'}`)
      : [`- No bundle ID ${STORE_BUNDLE_ID} in team ${TEAM_ID}`]),
    '',
    report.app ? `App Store Connect record: ${report.app.name} (${report.app.id}, SKU ${report.app.sku})` : 'App Store Connect record: none',
    `Last build number: ${lastBuild ?? 'none'}. The first new-client build must be higher (docs/client-switch-plan.md step 4).`,
    `Versions: ${versions.join(', ') || 'none'}`,
    '',
    'App groups and keychain groups have no App Store Connect API: confirm them in Certificates, Identifiers & Profiles.',
  ];
  console.log(lines.join('\n'));
  if (summary) appendFileSync(summary, `${lines.join('\n')}\n`);
  return report;
}

// External testing of the tester app (bipe-chat/bipe#658, M1 Public TestFlight). Every run writes a
// report. With enable (BIPE_EXTERNAL_TESTING=true) it fills missing beta app information and
// review details from the fork's record (BETA_SOURCES, read only there), adds the build to the external
// group and submits it to beta app review. With publicLink (BIPE_PUBLIC_LINK=true) it turns the
// group's public link on; it never turns a link off. It never prints the review contact or the
// demo account.
export const EXTERNAL_GROUP = 'Testers';
export const BETA_LOCALE = 'pt-BR';
export const BETA_TEXT = {
  description: 'O Bipe é um mensageiro brasileiro. Suas conversas e seus dados ficam no Brasil. Esta é a versão de testes do novo app.',
  whatToTest: 'Crie sua conta, converse com alguém que já usa o Bipe e passe a conta para outro celular pelo QR. Se você também tem o app antigo neste celular, use a chave de recuperação para ver suas mensagens antigas aqui. Se algo der errado, tire uma captura de tela e envie pelo TestFlight.',
  privacyPolicyUrl: 'https://bipe.chat/privacidade/',
};
// Records to copy beta information from, in order: the fork's store app, then its beta app
// "Bipe Chat" (chat.bipe.app.dev, external group "Amigos"). Both are read only.
export const BETA_SOURCES = [STORE.appId, BETA.appId];

// The house store standard §5 (bipe-chat/bipe#1630): the notes of a build that goes to an external group come
// from the changelog tool, never from a constant or the listing file. Nobody writes release notes into
// product/appstore.md. A build that stays internal keeps the fixed line BETA_TEXT.whatToTest.
export const WHATS_NEW_LIMIT = 4000;
// Tester notes: the iOS updates that are in no released build, newest first across all kinds (bipe-chat/bipe#1692).
// The vendor tool's "next" is every update here (changelog/config.json "version": "none") and groups by kind, so
// a trim would drop every fix. This reads Bipe's own build mapping (tools/changelog.mjs), which needs full git history.
export function iosNotes(updates) {
  return updates
    .filter((u) => u.platforms.includes('ios'))
    .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id))
    .map((u) => {
      const { headline, detail } = splitBody(u.body);
      const head = /[.!?]$/.test(headline) ? headline : `${headline}.`;
      return `• ${head}${detail ? ` ${detail}` : ''}`;
    })
    .join('\n');
}
export function changelogNotes(root = REPO_ROOT) {
  return iosNotes(unreleasedUpdates(root));
}
// Apple documents 4000 characters for the field; the OpenAPI file states no maximum (unverified, 4 December 2026).
// The input is newest first (iosNotes), so the trim keeps the newest lines.
export function trimNotes(text, limit = WHATS_NEW_LIMIT) {
  const lines = text.split('\n').map((l) => l.trimEnd()).filter((l) => l.trim());
  const kept = [];
  let size = 0;
  for (const line of lines) {
    const add = line.length + (kept.length ? 1 : 0);
    if (size + add > limit) break;
    kept.push(line);
    size += add;
  }
  return kept.length ? kept.join('\n') : (lines[0] ?? '').slice(0, limit);
}
// A changelog tool that fails, or has no notes, falls back to the fixed line: the testers still get a text.
export function externalNotes(root = REPO_ROOT) {
  try {
    const notes = trimNotes(changelogNotes(root));
    if (notes) return notes;
    console.error('::warning::the changelog has no notes for the next version; using the fixed line');
  } catch (err) {
    console.error(`::warning::changelog notes failed (${err.message}); using the fixed line`);
  }
  return BETA_TEXT.whatToTest;
}
const LOCALIZATION_FIELDS = ['description', 'feedbackEmail', 'marketingUrl', 'privacyPolicyUrl'];
const REVIEW_FIELDS = ['contactFirstName', 'contactLastName', 'contactPhone', 'contactEmail', 'demoAccountName', 'demoAccountPassword', 'demoAccountRequired', 'notes'];
const REVIEW_REQUIRED = ['contactFirstName', 'contactLastName', 'contactPhone', 'contactEmail'];
const empty = (v) => v === null || v === undefined || v === '';
// The fork's record can lack a resource; a 404 there means "nothing to copy".
const orNull = (p) => p.catch((err) => { if (err.status === 404) return { data: null }; throw err; });

export async function external(call, buildNumber, { enable = false, publicLink = false, set = STORE, summary = process.env.GITHUB_STEP_SUMMARY, notes = null } = {}) {
  const app = await findApp(call, set);
  if (!app) throw new Error(`no app record for ${set.appId}`);
  const missing = [];
  const lines = [`## External TestFlight (${set.appName})`, ''];

  const groups = await call('GET', `/v1/apps/${app.id}/betaGroups?limit=200`);
  let group = groups.data.find((g) => !g.attributes.isInternalGroup) ?? null;
  let locs = (await call('GET', `/v1/apps/${app.id}/betaAppLocalizations?limit=50`)).data;
  let review = (await call('GET', `/v1/apps/${app.id}/betaAppReviewDetail`)).data;
  const list = await call('GET', `/v1/builds?filter[app]=${app.id}&filter[version]=${buildNumber}&limit=10`);
  const build = list.data[0] ?? null;

  if (enable) {
    let store = null;
    for (const appId of BETA_SOURCES.filter((id) => id !== set.appId)) {
      store = await findApp(call, { appId });
      if (store) break;
    }
    const storeLocs = store ? (await orNull(call('GET', `/v1/apps/${store.id}/betaAppLocalizations?limit=50`))).data ?? [] : [];
    const storeReview = store ? (await orNull(call('GET', `/v1/apps/${store.id}/betaAppReviewDetail`))).data : null;

    // Beta app information: the app's own values first, then the fork's, then BETA_TEXT.
    const loc = locs.find((l) => l.attributes.locale === BETA_LOCALE) ?? null;
    const from = storeLocs.find((l) => l.attributes.locale === BETA_LOCALE)?.attributes ?? {};
    const want = {};
    for (const f of LOCALIZATION_FIELDS) {
      if (!empty(loc?.attributes[f])) continue;
      const v = empty(from[f]) ? BETA_TEXT[f] : from[f];
      if (!empty(v)) want[f] = v;
    }
    if (!loc) {
      const made = await call('POST', '/v1/betaAppLocalizations', {
        data: { type: 'betaAppLocalizations', attributes: { locale: BETA_LOCALE, ...want }, relationships: { app: { data: { type: 'apps', id: app.id } } } },
      });
      locs = [...locs, made.data];
    } else if (Object.keys(want).length) {
      const made = await call('PATCH', `/v1/betaAppLocalizations/${loc.id}`, { data: { type: 'betaAppLocalizations', id: loc.id, attributes: want } });
      locs = locs.map((l) => (l.id === loc.id ? made.data : l));
    }

    // Review contact and demo account: copied from the fork's record where the app has none.
    const copy = {};
    for (const f of REVIEW_FIELDS) {
      if (empty(review.attributes[f]) && !empty(storeReview?.attributes?.[f])) copy[f] = storeReview.attributes[f];
    }
    if (Object.keys(copy).length) {
      review = (await call('PATCH', `/v1/betaAppReviewDetails/${review.id}`, { data: { type: 'betaAppReviewDetails', id: review.id, attributes: copy } })).data;
    }

    if (!group) {
      group = (await call('POST', '/v1/betaGroups', {
        data: {
          type: 'betaGroups',
          attributes: { name: EXTERNAL_GROUP, isInternalGroup: false, publicLinkEnabled: publicLink, publicLinkLimitEnabled: false },
          relationships: { app: { data: { type: 'apps', id: app.id } } },
        },
      })).data;
    } else if (publicLink && !group.attributes.publicLinkEnabled) {
      group = (await call('PATCH', `/v1/betaGroups/${group.id}`, { data: { type: 'betaGroups', id: group.id, attributes: { publicLinkEnabled: true, publicLinkLimitEnabled: false } } })).data;
    }
  }

  const loc = locs.find((l) => l.attributes.locale === BETA_LOCALE) ?? null;
  for (const f of ['description', 'feedbackEmail', 'privacyPolicyUrl']) if (empty(loc?.attributes[f])) missing.push(`beta app ${f} (${BETA_LOCALE})`);
  for (const f of REVIEW_REQUIRED) if (empty(review?.attributes[f])) missing.push(`review ${f}`);
  if (review?.attributes.demoAccountRequired && empty(review.attributes.demoAccountName)) missing.push('review demo account');

  let state = null;
  if (build) {
    state = (await call('GET', `/v1/builds/${build.id}/buildBetaDetail`)).data?.attributes?.externalBuildState ?? null;
    if (enable && group) {
      const bl = (await call('GET', `/v1/builds/${build.id}/betaBuildLocalizations?limit=50`)).data.find((l) => l.attributes.locale === BETA_LOCALE);
      // "What to Test" is optional for beta review. The API attribute is whatsNew: on 26 Oct 2026 the attribute
      // whatToTest was rejected (409 ENTITY_ERROR.ATTRIBUTE.UNKNOWN). A failure here warns and the build still
      // goes to review. The internal step wrote the fixed line; an external build gets the changelog notes.
      const whatsNew = notes ?? externalNotes();
      try {
        if (!bl) {
          await call('POST', '/v1/betaBuildLocalizations', {
            data: { type: 'betaBuildLocalizations', attributes: { locale: BETA_LOCALE, whatsNew }, relationships: { build: { data: { type: 'builds', id: build.id } } } },
          });
          console.log(`What to Test for build ${buildNumber}: changelog notes, ${whatsNew.length} characters`);
        } else if (bl.attributes.whatsNew !== whatsNew) {
          await call('PATCH', `/v1/betaBuildLocalizations/${bl.id}`, { data: { type: 'betaBuildLocalizations', id: bl.id, attributes: { whatsNew } } });
          console.log(`What to Test for build ${buildNumber}: changelog notes, ${whatsNew.length} characters`);
        }
      } catch (err) {
        console.error(`::warning::What to Test for build ${buildNumber} not set: ${err.message}`);
      }
      await call('POST', `/v1/betaGroups/${group.id}/relationships/builds`, { data: [{ type: 'builds', id: build.id }] });
      if (state === 'READY_FOR_BETA_SUBMISSION' && !missing.length) {
        try {
          await call('POST', '/v1/betaAppReviewSubmissions', { data: { type: 'betaAppReviewSubmissions', relationships: { build: { data: { type: 'builds', id: build.id } } } } });
          state = 'WAITING_FOR_BETA_REVIEW';
        } catch (err) {
          console.error(`::warning::beta review submission of build ${buildNumber} failed: ${err.message}`);
        }
      }
    }
  }

  lines.push(
    `External testing: ${enable ? 'on' : 'off'} (BIPE_EXTERNAL_TESTING). Public link: ${publicLink ? 'on' : 'off'} (BIPE_PUBLIC_LINK).`,
    group
      ? `Group: ${group.attributes.name}, public link ${group.attributes.publicLinkEnabled ? (group.attributes.publicLink ?? 'on') : 'off'}`
      : 'Group: none',
    `Build ${buildNumber}: ${build ? (state ?? 'no beta detail') : 'not found'}`,
    missing.length ? `Missing for beta review: ${missing.join(', ')}` : 'Beta review information: complete',
  );
  if (enable && missing.length) console.error(`::warning::beta review needs: ${missing.join(', ')}`);
  console.log(lines.join('\n'));
  if (summary) appendFileSync(summary, `${lines.join('\n')}\n`);
  return { group, state, missing };
}

async function main([cmd, arg, ...rest]) {
  if (cmd === 'accessibility') {
    const args = [arg, ...rest].filter(Boolean);
    const path = args.find((a) => !a.startsWith('--')) ?? join('..', 'bipe-shared', 'product', 'appstore.md');
    const attributes = accessibilityPlan(readFileSync(path, 'utf8'));
    for (const [name, field] of Object.entries(ACCESSIBILITY_FIELDS)) console.log(`${name}: ${attributes[field] ? 'yes' : 'no'}`);
    if (args.includes('--dry-run')) return 0;
    const set = idSet(process.env.BIPE_ID_SET || 'store');
    const result = await accessibility(client(), attributes, { set, publish: args.includes('--publish') });
    console.log(`Declaration ${result.id} for ${set.appId}: ${result.published ? 'published' : 'draft (not on the App Store page; --publish shows it)'}`);
    return 0;
  }
  if (cmd === 'privacy') {
    // The App Privacy answers have no API route: MZ enters them by hand from this printout (bipe-chat/bipe#1630).
    const shared = resolve(process.env.BIPE_SHARED ?? join(REPO_ROOT, '../bipe-shared'));
    const path = arg && !arg.startsWith('--') ? arg : join(shared, 'product/appstore.md');
    const { parseAppstore } = await import(pathToFileURL(join(shared, 'tools/lib/appstore.mjs')).href);
    const privacy = parseAppstore(readFileSync(path, 'utf8')).other['App Privacy'];
    if (!privacy?.lead) throw new Error(`${path} has no ## App Privacy section`);
    console.log(privacy.lead);
    return 0;
  }
  const call = client();
  const set = idSet(process.env.BIPE_ID_SET || 'store');
  if (cmd === 'prepare') {
    // A missing app record skips only the TestFlight steps (output app=false); the ad hoc IPA needs no record.
    const app = await prepare(call, set, { optional: process.env.BIPE_RECORD_OPTIONAL === 'true' });
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `app=${app ? 'true' : 'false'}\n`);
    return 0;
  }
  if (cmd === 'distribute' && /^\d+$/.test(arg ?? '')) {
    await distribute(call, arg, { set });
    return 0;
  }
  if (cmd === 'signing' && /^[0-9A-Fa-f]+$/.test(arg ?? '')) {
    await signing(call, arg, { set });
    return 0;
  }
  if (cmd === 'external' && /^\d+$/.test(arg ?? '')) {
    await external(call, arg, {
      set,
      enable: process.env.BIPE_EXTERNAL_TESTING === 'true',
      publicLink: process.env.BIPE_PUBLIC_LINK === 'true',
    });
    return 0;
  }
  if (cmd === 'appstore' && /^\d+$/.test(arg ?? '')) {
    const { appstore, appstorePlan } = await import('./asc-appstore.mjs');
    const shared = resolve(process.env.BIPE_SHARED ?? join(REPO_ROOT, '../bipe-shared'));
    const { loadAppstore } = await import(pathToFileURL(join(shared, 'tools/lib/appstore.mjs')).href);
    const app = await findApp(call, set);
    if (!app) throw new Error(`no app record for ${set.appId}`);
    const result = await appstore(call, arg, {
      app,
      plan: appstorePlan(loadAppstore(shared)),
      images: resolve(process.env.STORE_IMAGES ?? join(REPO_ROOT, '../bipe-web/out/appstore')),
      inviteCode: process.env.REVIEW_INVITE_CODE,
      submit: rest.includes('--submit'),
    });
    const line = `App Store: version ${result.version}, build ${result.build}, ${result.state}`;
    console.log(line);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## App Store\n\n${line}\n`);
    return 0;
  }
  if (cmd === 'certificates') {
    await certificates(call);
    return 0;
  }
  if (cmd === 'store-ids') {
    // With a build number: fail unless it is higher than the store app's last build (docs/client-switch-plan.md step 4).
    const report = await storeIds(call);
    if (/^\d+$/.test(arg ?? '') && report.lastBuild !== null && Number(arg) <= report.lastBuild) {
      throw new Error(`build number ${arg} is not higher than the store app's last build ${report.lastBuild}: raise "build" in version.json (tools/version.mjs)`);
    }
    return 0;
  }
  console.error('usage: [BIPE_ID_SET=store|beta|bench] node tools/asc.mjs prepare | distribute <build-number> | external <build-number> | signing <serial> | certificates | store-ids [<build-number>] | appstore <build-number> [--submit] | accessibility [--dry-run] [--publish] [<appstore.md>] | privacy [<appstore.md>]');
  return 2;
}

if (isMain(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err) => {
      console.error(`::error::${err.message}`);
      process.exit(1);
    },
  );
}
