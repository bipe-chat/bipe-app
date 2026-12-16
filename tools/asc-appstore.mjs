// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: APP-STORE-PERMISSION.md (AGPL section 7)
// Copyright 2026 Bipe contributors

// App Store submission of the release app chat.bipe.app (bipe-chat/bipe#604, ADR 0313 in bipe-chat/bipe).
// `node tools/asc.mjs appstore <n> [--submit]` runs it:
//   1. App information from bipe-shared product/appstore.md: name, subtitle and privacy policy URL per locale, the
//      categories, the age rating (## Age rating), the content rights declaration.
//   2. Price free and availability in Brazil only (ADR 0313), when the app has none yet.
//   3. The editable App Store version: its version string becomes the build's version, copyright, release on
//      approval with a phased release; per locale the description, keywords, promotional text, support and
//      marketing URLs, and the iPhone screenshots from the bipe-web store images (STORE_IMAGES/iphone69).
//   4. Build <n> (testflight.yml uploads it, ADR 0294) after it is processed.
//   5. Review details: the contact from the app's TestFlight review details, the reviewer invite code
//      (REVIEW_INVITE_CODE) in the notes. The script never prints the code or the contact.
//   6. With --submit only: a review submission with the version, submitted to App Review.
// Every step reads first and writes only what differs, so a second run changes nothing.
// App Store Connect has no API for the App Privacy answers: `node tools/asc.mjs privacy` prints them for the form.
// Request shapes: Apple's App Store Connect API reference, checked against the live API on 10 December 2026.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const APP_LOCALES = ['pt-BR', 'en-US'];
export const TERRITORIES = ['BRA'];
export const BASE_TERRITORY = 'BRA';
// The app shows map tiles and link previews it does not own (maps.bipe.net.br serves OpenStreetMap data).
export const CONTENT_RIGHTS = 'USES_THIRD_PARTY_CONTENT';
// bipe-web devices.mjs: the 6.9" set keeps the API name of the 6.7" slot.
export const SCREENSHOT_TYPES = { IPHONE_69: 'APP_IPHONE_67', IPAD_PRO_3GEN_129: 'APP_IPAD_PRO_3GEN_129' };
export const IMAGE_SET = 'iphone69';
// App Store Connect refuses a submission without a 13" iPad screenshot, although the build is iPhone-only
// (STATE_ERROR.SCREENSHOT_REQUIRED.IPAD_13_PROFILE, 2026-12-15). bipe-web renders the set from the iPhone panels.
export const IMAGE_SETS = [IMAGE_SET, 'ipad13'];
const EDITABLE = ['PREPARE_FOR_SUBMISSION', 'DEVELOPER_REJECTED', 'REJECTED', 'METADATA_REJECTED', 'INVALID_BINARY'];

// ## Age rating of appstore.md: question -> ageRatingDeclarations attributes. A content level ("None") goes to
// the level attributes, a yes or no to the flag attributes.
const LEVELS = ['alcoholTobaccoOrDrugUseOrReferences', 'contests', 'gamblingSimulated', 'gunsOrOtherWeapons', 'horrorOrFearThemes', 'profanityOrCrudeHumor', 'sexualContentGraphicAndNudity', 'sexualContentOrNudity', 'violenceCartoonOrFantasy', 'violenceRealisticProlongedGraphicOrSadistic', 'violenceRealistic'];
export const AGE_QUESTIONS = {
  'Violence, horror, sexual content, nudity, profanity, weapons, drugs, alcohol, tobacco, gambling, simulated gambling, contests': { levels: LEVELS, flags: ['gambling'] },
  'Mature or suggestive themes': { levels: ['matureOrSuggestiveThemes'] },
  'Medical or treatment information': { levels: ['medicalOrTreatmentInformation'] },
  'Health or wellness topics': { flags: ['healthOrWellnessTopics'] },
  'User-generated content': { flags: ['userGeneratedContent'] },
  'Messaging and chat': { flags: ['messagingAndChat'] },
  'Shared location': { flags: ['sharedLocation'] },
  'Social media': { flags: ['socialMedia'] },
  'Dating and relationships': { flags: ['datingAndRelationships'] },
  'Unrestricted web access': { flags: ['unrestrictedWebAccess'] },
  Advertising: { flags: ['advertising'] },
  'Loot boxes': { flags: ['lootBox'] },
  'Parental controls': { flags: ['parentalControls'] },
  'Age assurance': { flags: ['ageAssurance'] },
};
const LEVEL_ANSWERS = { None: 'NONE', 'Infrequent or mild': 'INFREQUENT_OR_MILD', 'Frequent or intense': 'FREQUENT_OR_INTENSE' };

function rows(lead) {
  const lines = lead.split('\n').map((l) => l.trim()).filter((l) => l.startsWith('|'));
  return lines.slice(2).map((l) => l.replace(/^\||\|$/g, '').split('|').map((c) => c.trim()));
}

/** The age rating attributes from the ## Age rating table. Fails on a missing, unknown or unclear row. */
export function agePlan(listing) {
  const lead = listing.other?.['Age rating']?.lead;
  if (!lead) throw new Error('appstore.md has no ## Age rating section');
  const attributes = {};
  const seen = new Set();
  for (const [question, answer] of rows(lead)) {
    const map = AGE_QUESTIONS[question];
    if (!map) throw new Error(`## Age rating: unknown question "${question}"`);
    seen.add(question);
    for (const f of map.levels ?? []) {
      const level = answer === 'No' ? 'NONE' : LEVEL_ANSWERS[answer];
      if (!level) throw new Error(`## Age rating: "${question}" is "${answer}", not a level`);
      attributes[f] = level;
    }
    for (const f of map.flags ?? []) {
      if (!['Yes', 'No', 'None'].includes(answer)) throw new Error(`## Age rating: "${question}" is "${answer}", not Yes or No`);
      attributes[f] = answer === 'Yes';
    }
  }
  const missing = Object.keys(AGE_QUESTIONS).filter((q) => !seen.has(q));
  if (missing.length) throw new Error(`## Age rating: missing ${missing.join('; ')}`);
  // Only an app with social media can be age restricted for it.
  attributes.socialMediaAgeRestricted = false;
  return attributes;
}

/** Everything the App Store page takes from appstore.md. A locale with no description is left out. */
export function appstorePlan(listing) {
  const ios = listing.platforms?.ios;
  if (!ios) throw new Error('appstore.md has no iOS platform');
  const shared = ios.shared;
  for (const f of ['support_url', 'marketing_url', 'privacy_url', 'copyright', 'primary_category']) {
    if (!shared[f]) throw new Error(`appstore.md: iOS ${f} is empty`);
  }
  const locales = APP_LOCALES.filter((l) => ios.locales[l]?.description).map((locale) => {
    const f = ios.locales[locale];
    for (const k of ['name', 'description', 'keywords']) if (!f[k]) throw new Error(`appstore.md: iOS ${locale} ${k} is empty`);
    return {
      locale,
      info: { name: f.name, subtitle: f.subtitle ?? null, privacyPolicyUrl: shared.privacy_url },
      version: { description: f.description, keywords: f.keywords, promotionalText: f.promotional_text ?? null, supportUrl: shared.support_url, marketingUrl: shared.marketing_url },
    };
  });
  if (!locales.length) throw new Error('appstore.md: no iOS locale has a description');
  return {
    locales,
    copyright: shared.copyright,
    primaryCategory: shared.primary_category,
    secondaryCategory: shared.secondary_category ?? null,
    age: agePlan(listing),
  };
}

/** The screenshots of one set and locale from the bipe-web store images, in panel order. */
export function screenshotFiles(images, locale, set = IMAGE_SET) {
  const dir = join(images, set, locale);
  const file = join(dir, 'manifest.json');
  if (!existsSync(file)) return null;
  const manifest = JSON.parse(readFileSync(file, 'utf8'));
  const type = SCREENSHOT_TYPES[manifest.ascDeviceType];
  if (!type) throw new Error(`${file}: no App Store screenshot type for ${manifest.ascDeviceType}`);
  const exports = [...manifest.exports].sort((a, b) => a.order - b.order).slice(0, 10);
  return { type, files: exports.map((e) => join(dir, e.file)) };
}

/** The review notes. The invite code is the way in: sign-up is by invite (ADR 0072). */
export function reviewNotes(inviteCode) {
  return [
    'Bipe is a messaging app. Sign-up is by invite only.',
    `To create an account: open the app, start a new account, and enter this invite code: ${inviteCode}`,
    'Then type a name, accept the terms and choose an 8-digit PIN. The app asks for no phone number, no email and no password.',
    'The code is for App Review only. It works for many accounts.',
    '',
    // App Review asks every new app for these points (Guideline 2.1, 16 Dec 2026). Facts: bipe-web privacy policy.
    'PURPOSE AND AUDIENCE',
    'Bipe is a free messaging app for people in Brazil. It helps them know who they are talking to: a person they do not know arrives as a request, and the app warns about common scam signs, such as a rushed payment request. The check runs on the phone. A business can also serve its customers in the app.',
    '',
    'MAIN FEATURES',
    'Start a chat with the @ of another person or with their QR code. To test with two people, create two accounts with the invite code. No sample files are needed.',
    'Voice and video calls: the call buttons at the top of a chat.',
    'Report: hold a message and choose report. Block or report a person: open their profile.',
    'Delete the account: You tab, Your account, Delete account.',
    '',
    'EXTERNAL SERVICES',
    'Bipe runs its own servers in Brazil for messages, media, calls (LiveKit software) and maps (OpenStreetMap data). Messages and calls are end to end encrypted.',
    'Apple: push notifications, App Attest at sign-up, iCloud Keychain for the return code, Declared Age Range, and an optional link to an Apple account.',
    'gov.br, the sign-in of the Brazilian government: optional identity check. Public company records: optional company badge.',
    'Locaweb sends e-mail to the optional recovery address. A support tool hosted in the EU receives the chat with Bipe Support.',
    'No advertising. No payment processor. Voice messages are transcribed on the phone. A user can add their own AI assistant to a chat.',
    '',
    'REGIONS AND REGULATION',
    'The app is offered in Brazil, in Portuguese and English, with the same features in every region of Brazil. It does not operate in a highly regulated industry and needs no licence for third-party material.',
    '',
    'PURCHASES',
    'None. The app has no in-app purchases and no paid features.',
  ].join('\n');
}

const differs = (want, have = {}) => Object.fromEntries(Object.entries(want).filter(([k, v]) => (have[k] ?? null) !== v));
const one = (list) => list.data?.[0] ?? null;

async function appInfoStep(call, app, plan, log) {
  const infos = (await call('GET', `/v1/apps/${app.id}/appInfos`)).data;
  const info = infos.find((i) => EDITABLE.includes(i.attributes?.state ?? i.attributes?.appStoreState)) ?? infos[0];
  if (!info) throw new Error('the app has no app info');
  const locs = (await call('GET', `/v1/appInfos/${info.id}/appInfoLocalizations?limit=50`)).data;
  for (const { locale, info: want } of plan.locales) {
    const have = locs.find((l) => l.attributes.locale === locale);
    if (!have) {
      await call('POST', '/v1/appInfoLocalizations', { data: { type: 'appInfoLocalizations', attributes: { locale, ...want }, relationships: { appInfo: { data: { type: 'appInfos', id: info.id } } } } });
      log(`app info ${locale}: created`);
    } else {
      const change = differs(want, have.attributes);
      if (Object.keys(change).length) {
        await call('PATCH', `/v1/appInfoLocalizations/${have.id}`, { data: { type: 'appInfoLocalizations', id: have.id, attributes: change } });
        log(`app info ${locale}: ${Object.keys(change).join(', ')}`);
      }
    }
  }
  const relationships = { primaryCategory: { data: { type: 'appCategories', id: plan.primaryCategory } } };
  if (plan.secondaryCategory) relationships.secondaryCategory = { data: { type: 'appCategories', id: plan.secondaryCategory } };
  await call('PATCH', `/v1/appInfos/${info.id}`, { data: { type: 'appInfos', id: info.id, relationships } });
  const age = (await call('GET', `/v1/appInfos/${info.id}/ageRatingDeclaration`)).data;
  const change = differs(plan.age, age?.attributes);
  if (age && Object.keys(change).length) {
    // App Store Connect refuses a partial set: send every answer.
    await call('PATCH', `/v1/ageRatingDeclarations/${age.id}`, { data: { type: 'ageRatingDeclarations', id: age.id, attributes: plan.age } });
    log(`age rating: ${Object.keys(change).length} answers`);
  }
  if (app.attributes?.contentRightsDeclaration !== CONTENT_RIGHTS) {
    await call('PATCH', `/v1/apps/${app.id}`, { data: { type: 'apps', id: app.id, attributes: { contentRightsDeclaration: CONTENT_RIGHTS } } });
    log(`content rights: ${CONTENT_RIGHTS}`);
  }
}

const notFound = (p) => p.then((r) => r, (err) => { if (err.status === 404) return null; throw err; });

async function priceStep(call, app, log) {
  const prices = await notFound(call('GET', `/v1/appPriceSchedules/${app.id}/manualPrices?limit=1`));
  if (!prices?.data?.length) {
    const points = (await call('GET', `/v1/apps/${app.id}/appPricePoints?filter[territory]=${BASE_TERRITORY}&limit=200`)).data;
    const free = points.find((p) => Number(p.attributes.customerPrice) === 0);
    if (!free) throw new Error(`no free price point in ${BASE_TERRITORY}`);
    await call('POST', '/v1/appPriceSchedules', {
      data: { type: 'appPriceSchedules', relationships: { app: { data: { type: 'apps', id: app.id } }, baseTerritory: { data: { type: 'territories', id: BASE_TERRITORY } }, manualPrices: { data: [{ type: 'appPrices', id: '${free}' }] } } },
      included: [{ type: 'appPrices', id: '${free}', attributes: { startDate: null }, relationships: { appPricePoint: { data: { type: 'appPricePoints', id: free.id } } } }],
    });
    log('price: free');
  }
  const availability = await notFound(call('GET', `/v1/apps/${app.id}/appAvailabilityV2`));
  if (!availability?.data) {
    // The API takes every territory in one request, each available or not.
    const all = (await call('GET', '/v1/territories?limit=200')).data.map((t) => t.id);
    const items = all.map((t) => ({ type: 'territoryAvailabilities', id: `\${${t}}`, attributes: { available: TERRITORIES.includes(t) }, relationships: { territory: { data: { type: 'territories', id: t } } } }));
    await call('POST', '/v2/appAvailabilities', {
      data: { type: 'appAvailabilities', attributes: { availableInNewTerritories: false }, relationships: { app: { data: { type: 'apps', id: app.id } }, territoryAvailabilities: { data: items.map(({ type, id }) => ({ type, id })) } } },
      included: items,
    });
    log(`availability: ${TERRITORIES.join(', ')} only`);
  }
}

async function findBuild(call, app, buildNumber, { timeoutMs, pollMs, sleep }) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const list = await call('GET', `/v1/builds?filter[app]=${app.id}&filter[version]=${buildNumber}&include=preReleaseVersion&limit=10`);
    const build = list.data[0] ?? null;
    const state = build?.attributes.processingState ?? 'NOT_YET_VISIBLE';
    if (state === 'VALID') {
      const pre = (list.included ?? []).find((i) => i.type === 'preReleaseVersions' && i.id === build.relationships?.preReleaseVersion?.data?.id);
      if (!pre?.attributes?.version) throw new Error(`build ${buildNumber} has no version string`);
      return { build, versionString: pre.attributes.version };
    }
    if (state === 'FAILED' || state === 'INVALID') throw new Error(`build ${buildNumber} is ${state}`);
    if (Date.now() > deadline) throw new Error(`build ${buildNumber} is ${state}, not processed in time`);
    await sleep(pollMs);
  }
}

async function versionStep(call, app, plan, versionString, log) {
  const versions = (await call('GET', `/v1/apps/${app.id}/appStoreVersions?filter[platform]=IOS&limit=20`)).data;
  let version = versions.find((v) => EDITABLE.includes(v.attributes.appStoreState ?? v.attributes.appVersionState)) ?? null;
  if (!version) {
    version = (await call('POST', '/v1/appStoreVersions', { data: { type: 'appStoreVersions', attributes: { platform: 'IOS', versionString, copyright: plan.copyright, releaseType: 'AFTER_APPROVAL' }, relationships: { app: { data: { type: 'apps', id: app.id } } } } })).data;
    log(`version ${versionString}: created`);
  } else {
    const change = differs({ versionString, copyright: plan.copyright, releaseType: 'AFTER_APPROVAL' }, version.attributes);
    if (Object.keys(change).length) {
      version = (await call('PATCH', `/v1/appStoreVersions/${version.id}`, { data: { type: 'appStoreVersions', id: version.id, attributes: change } })).data;
      log(`version ${versionString}: ${Object.keys(change).join(', ')}`);
    }
  }
  const locs = (await call('GET', `/v1/appStoreVersions/${version.id}/appStoreVersionLocalizations?limit=50`)).data;
  const byLocale = {};
  for (const { locale, version: want } of plan.locales) {
    let have = locs.find((l) => l.attributes.locale === locale);
    if (!have) {
      have = (await call('POST', '/v1/appStoreVersionLocalizations', { data: { type: 'appStoreVersionLocalizations', attributes: { locale, ...want }, relationships: { appStoreVersion: { data: { type: 'appStoreVersions', id: version.id } } } } })).data;
      log(`version text ${locale}: created`);
    } else {
      const change = differs(want, have.attributes);
      if (Object.keys(change).length) {
        await call('PATCH', `/v1/appStoreVersionLocalizations/${have.id}`, { data: { type: 'appStoreVersionLocalizations', id: have.id, attributes: change } });
        log(`version text ${locale}: ${Object.keys(change).join(', ')}`);
      }
    }
    byLocale[locale] = have;
  }
  const phased = (await call('GET', `/v1/appStoreVersions/${version.id}/appStoreVersionPhasedRelease`)).data;
  if (!phased) {
    await call('POST', '/v1/appStoreVersionPhasedReleases', { data: { type: 'appStoreVersionPhasedReleases', attributes: { phasedReleaseState: 'INACTIVE' }, relationships: { appStoreVersion: { data: { type: 'appStoreVersions', id: version.id } } } } });
    log('phased release: on (starts at release)');
  }
  return { version, localizations: byLocale };
}

const md5 = (bytes) => createHash('md5').update(bytes).digest('hex');

/** Puts each file of `shots` into the locale's screenshot set, in order. A set with the same files is left alone. */
async function screenshotStep(call, localization, shots, { read, put, log, locale }) {
  const sets = (await call('GET', `/v1/appStoreVersionLocalizations/${localization.id}/appScreenshotSets?limit=50`)).data;
  let set = sets.find((s) => s.attributes.screenshotDisplayType === shots.type);
  if (!set) {
    set = (await call('POST', '/v1/appScreenshotSets', { data: { type: 'appScreenshotSets', attributes: { screenshotDisplayType: shots.type }, relationships: { appStoreVersionLocalization: { data: { type: 'appStoreVersionLocalizations', id: localization.id } } } } })).data;
  }
  const files = shots.files.map((path) => ({ path, bytes: read(path) }));
  const have = (await call('GET', `/v1/appScreenshotSets/${set.id}/appScreenshots?limit=50`)).data;
  const same = have.length === files.length && have.every((s, i) => s.attributes?.sourceFileChecksum === md5(files[i].bytes) && s.attributes?.assetDeliveryState?.state === 'COMPLETE');
  if (same) return;
  for (const s of have) await call('DELETE', `/v1/appScreenshots/${s.id}`);
  for (const { path, bytes } of files) {
    const name = path.split('/').pop();
    const made = (await call('POST', '/v1/appScreenshots', { data: { type: 'appScreenshots', attributes: { fileName: name, fileSize: bytes.length }, relationships: { appScreenshotSet: { data: { type: 'appScreenshotSets', id: set.id } } } } })).data;
    for (const op of made.attributes.uploadOperations ?? []) {
      await put(op.method, op.url, Object.fromEntries((op.requestHeaders ?? []).map((h) => [h.name, h.value])), bytes.subarray(op.offset, op.offset + op.length));
    }
    await call('PATCH', `/v1/appScreenshots/${made.id}`, { data: { type: 'appScreenshots', id: made.id, attributes: { uploaded: true, sourceFileChecksum: md5(bytes) } } });
  }
  log(`screenshots ${locale}: ${files.length} (${shots.type})`);
}

async function reviewStep(call, app, version, inviteCode, log) {
  const beta = (await call('GET', `/v1/apps/${app.id}/betaAppReviewDetail`)).data?.attributes ?? {};
  const want = {
    contactFirstName: beta.contactFirstName ?? null,
    contactLastName: beta.contactLastName ?? null,
    contactPhone: beta.contactPhone ?? null,
    contactEmail: beta.contactEmail ?? null,
    demoAccountRequired: false,
    notes: reviewNotes(inviteCode),
  };
  const missing = ['contactFirstName', 'contactLastName', 'contactPhone', 'contactEmail'].filter((f) => !want[f]);
  if (missing.length) throw new Error(`the TestFlight review details have no ${missing.join(', ')}`);
  const have = (await call('GET', `/v1/appStoreVersions/${version.id}/appStoreReviewDetail`)).data;
  if (!have) {
    await call('POST', '/v1/appStoreReviewDetails', { data: { type: 'appStoreReviewDetails', attributes: want, relationships: { appStoreVersion: { data: { type: 'appStoreVersions', id: version.id } } } } });
    log('review details: set');
  } else {
    const change = differs(want, have.attributes);
    if (Object.keys(change).length) {
      await call('PATCH', `/v1/appStoreReviewDetails/${have.id}`, { data: { type: 'appStoreReviewDetails', id: have.id, attributes: change } });
      log(`review details: ${Object.keys(change).length} fields`);
    }
  }
}

async function submitStep(call, app, version, log) {
  const open = (await call('GET', `/v1/reviewSubmissions?filter[app]=${app.id}&filter[platform]=IOS&filter[state]=READY_FOR_REVIEW,WAITING_FOR_REVIEW,IN_REVIEW,UNRESOLVED_ISSUES&limit=10`)).data;
  if (open.some((s) => s.attributes.state !== 'READY_FOR_REVIEW')) {
    log(`App Review: a submission is already ${open.find((s) => s.attributes.state !== 'READY_FOR_REVIEW').attributes.state}`);
    return 'ALREADY_SUBMITTED';
  }
  const submission = open[0] ?? (await call('POST', '/v1/reviewSubmissions', { data: { type: 'reviewSubmissions', attributes: { platform: 'IOS' }, relationships: { app: { data: { type: 'apps', id: app.id } } } } })).data;
  const items = (await call('GET', `/v1/reviewSubmissions/${submission.id}/items?limit=50`)).data;
  if (!items.length) {
    await call('POST', '/v1/reviewSubmissionItems', { data: { type: 'reviewSubmissionItems', relationships: { reviewSubmission: { data: { type: 'reviewSubmissions', id: submission.id } }, appStoreVersion: { data: { type: 'appStoreVersions', id: version.id } } } } });
  }
  await call('PATCH', `/v1/reviewSubmissions/${submission.id}`, { data: { type: 'reviewSubmissions', id: submission.id, attributes: { submitted: true } } });
  log('App Review: submitted');
  return 'WAITING_FOR_REVIEW';
}

export async function appstore(call, buildNumber, {
  app, plan, images, inviteCode, submit = false,
  read = readFileSync, put = uploadPart, log = console.log,
  timeoutMs = 60 * 60 * 1000, pollMs = 30 * 1000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
} = {}) {
  if (!inviteCode) throw new Error('REVIEW_INVITE_CODE is not set');
  const shots = IMAGE_SETS.flatMap((set) => plan.locales.map(({ locale }) => ({ set, locale, ...screenshotFiles(images, locale, set) })));
  const noShots = shots.filter((s) => !s.files?.length).map((s) => `${s.set} ${s.locale}`);
  if (noShots.length) throw new Error(`no store images for ${noShots.join(', ')} in ${images}; run pnpm store:images --device <set> in bipe-web`);
  await appInfoStep(call, app, plan, log);
  await priceStep(call, app, log);
  const { build, versionString } = await findBuild(call, app, buildNumber, { timeoutMs, pollMs, sleep });
  const { version, localizations } = await versionStep(call, app, plan, versionString, log);
  for (const shot of shots) await screenshotStep(call, localizations[shot.locale], shot, { read, put, log, locale: shot.locale });
  const attached = (await call('GET', `/v1/appStoreVersions/${version.id}/build`)).data;
  if (attached?.id !== build.id) {
    await call('PATCH', `/v1/appStoreVersions/${version.id}/relationships/build`, { data: { type: 'builds', id: build.id } });
    log(`build ${buildNumber}: attached to version ${versionString}`);
  }
  await reviewStep(call, app, version, inviteCode, log);
  const state = submit ? await submitStep(call, app, version, log) : 'NOT_SUBMITTED';
  return { version: versionString, build: buildNumber, state };
}

/** One part of an asset upload, to the URL App Store Connect gave. */
export async function uploadPart(method, url, headers, body) {
  const res = await fetch(url, { method, headers, body });
  if (!res.ok) throw new Error(`screenshot upload failed: ${res.status}`);
}
