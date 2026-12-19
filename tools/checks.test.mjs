// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: APP-STORE-PERMISSION.md (AGPL section 7)
// Copyright 2026 Bipe contributors

// Tests for the licence gates. Run: node --test tools/*.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { checkDenyList } from './deny-list.mjs';
import { cargoPackages, checkLicences, catalogLibraries, swiftPins, loadTable } from './licences.mjs';
import { checkHeaders, HEADER } from './headers.mjs';
import { checkStrings, findLiterals, isUserText } from './strings.mjs';
import { provenanceLine, issueLine } from './provenance.mjs';
import { evaluate, flatNames, matchedTokens, parseCsv, tokenCounts } from './similarity.mjs';
import { checkSdkVersion, projectPin, resolvedPin, catalogPin } from './sdk-version.mjs';
import { exact, token, sameSerial, profileName, exportOptions, signing, certificates, storeIds, prepare, distribute, external, trimNotes, iosNotes, changelogNotes, externalNotes, WHATS_NEW_LIMIT, idSet, STORE, BETA, BENCH, BETA_TEXT } from './asc.mjs';
import { generateKeyPairSync, verify } from 'node:crypto';

function tree(files) {
  const root = mkdtempSync(join(tmpdir(), 'bipe-gates-'));
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), body);
  }
  return root;
}

const H = HEADER.join('\n') + '\n';

// Deny-list

test('deny-list passes an empty tree', () => {
  assert.deepEqual(checkDenyList(tree({})).errors, []);
});

test('deny-list passes allowed manifests', () => {
  const root = tree({
    'ios/project.yml': 'packages:\n  MatrixRustSDK:\n    url: https://github.com/matrix-org/matrix-rust-components-swift\n',
    'android/gradle/libs.versions.toml': '[libraries]\nsdk = { module = "org.matrix.rustcomponents:sdk-android", version = "1" }\n',
  });
  assert.deepEqual(checkDenyList(root).errors, []);
});

test('deny-list fails on compound-ios in project.yml', () => {
  const root = tree({ 'ios/project.yml': 'packages:\n  Compound:\n    url: https://github.com/element-hq/compound-ios\n' });
  const { errors } = checkDenyList(root);
  assert.ok(errors.some((e) => e.includes('compound-ios')));
  assert.ok(errors.some((e) => e.includes('element-hq/')));
});

test('deny-list fails on io.element in a Gradle file and on Package.resolved', () => {
  const root = tree({
    'android/app/build.gradle.kts': 'dependencies { implementation("io.element.android:foo:1.0") }\n',
    'ios/Bipe.xcworkspace/xcshareddata/swiftpm/Package.resolved': '{"pins":[{"identity":"matrix-rich-text-editor-swift"}]}',
  });
  const { errors } = checkDenyList(root);
  assert.equal(errors.length, 2);
});

test('deny-list reads web/package.json', () => {
  const root = tree({ 'web/package.json': '{"dependencies":{"@vector-im/compound-web":"1.0.0"}}\n' });
  const { errors } = checkDenyList(root);
  assert.ok(errors.some((e) => e.startsWith('web/package.json:1') && e.includes('compound-web')));
  assert.deepEqual(checkDenyList(tree({ 'web/package.json': '{"dependencies":{"react":"19.0.0"}}\n' })).errors, []);
});

// Licences

test('licences pass with no dependencies', () => {
  assert.deepEqual(checkLicences(tree({})).notes, ['no dependencies yet']);
});

test('licences pass the seeded SDKs and warn on an unverified one', () => {
  const root = tree({
    'ios/Bipe.xcworkspace/xcshareddata/swiftpm/Package.resolved': JSON.stringify({
      pins: [{ identity: 'matrix-rust-components-swift', location: 'https://github.com/matrix-org/matrix-rust-components-swift' }],
      version: 2,
    }),
    'android/gradle/libs.versions.toml':
      '[versions]\nsdk = "1"\n\n[libraries]\nmatrix-sdk = { module = "org.matrix.rustcomponents:sdk-android", version.ref = "sdk" }\n',
  });
  const result = checkLicences(root, loadTable());
  assert.deepEqual(result.errors, []);
  assert.equal(result.warnings.length, 0);
  const table = loadTable();
  const unverified = { ...table, packages: { ...table.packages, 'org.matrix.rustcomponents:sdk-android': { licence: 'Apache-2.0', unverified: true, note: 'test' } } };
  assert.equal(checkLicences(root, unverified).warnings.length, 1);
});

test('licences fail on a missing package and on a disallowed licence', () => {
  const table = { allowed: ['MIT'], packages: { 'gpl-lib': { licence: 'GPL-3.0-only' } } };
  const root = tree({
    'ios/Package.resolved': JSON.stringify({ object: { pins: [{ package: 'GPL-Lib' }, { package: 'unknown' }] }, version: 1 }),
  });
  const { errors } = checkLicences(root, table);
  assert.equal(errors.length, 2);
  assert.ok(errors[0].includes('GPL-3.0-only'));
  assert.ok(errors[1].includes('not in tools/licences.json'));
});

test('licences allow an EPL test dependency only on testImplementation lines (ADR 0148)', () => {
  const table = { allowed: ['MIT'], testOnly: ['EPL-1.0'], packages: { 'junit:junit': { licence: 'EPL-1.0', scope: 'test' } } };
  const catalog = '[libraries]\njunit = { module = "junit:junit", version = "4" }\n';
  const ok = tree({
    'android/gradle/libs.versions.toml': catalog,
    'android/lib/build.gradle.kts': 'dependencies {\n    testImplementation(libs.junit)\n}\n',
  });
  assert.deepEqual(checkLicences(ok, table).errors, []);
  const leak = tree({
    'android/gradle/libs.versions.toml': catalog,
    'android/lib/build.gradle.kts': 'dependencies {\n    implementation(libs.junit)\n}\n',
  });
  const { errors } = checkLicences(leak, table);
  assert.equal(errors.length, 1);
  assert.ok(errors[0].includes('outside testImplementation'));
  const noScope = { ...table, packages: { 'junit:junit': { licence: 'EPL-1.0' } } };
  assert.ok(checkLicences(ok, noScope).errors[0].includes('not allowed'));
});

test('licences allow a test dependency on screenshotTestImplementation lines (bipe-chat/bipe#457)', () => {
  const table = { allowed: ['Apache-2.0'], packages: { 'com.android.tools.screenshot:screenshot-validation-api': { licence: 'Apache-2.0', scope: 'test' } } };
  const catalog = '[libraries]\nscreenshot-validation-api = { module = "com.android.tools.screenshot:screenshot-validation-api", version = "1" }\n';
  const ok = tree({
    'android/gradle/libs.versions.toml': catalog,
    'android/app/build.gradle.kts': 'dependencies {\n    screenshotTestImplementation(libs.screenshot.validation.api)\n}\n',
  });
  assert.deepEqual(checkLicences(ok, table).errors, []);
  const leak = tree({
    'android/gradle/libs.versions.toml': catalog,
    'android/app/build.gradle.kts': 'dependencies {\n    implementation(libs.screenshot.validation.api)\n}\n',
  });
  assert.ok(checkLicences(leak, table).errors[0].includes('outside testImplementation and screenshotTestImplementation'));
});

test('licences allow a Play services dependency only on playImplementation lines (ADR 0150)', () => {
  const name = 'com.google.android.gms:play-services-auth-blockstore';
  const table = { allowed: ['MIT'], playOnly: ['LicenseRef-Android-SDK-License'], packages: { [name]: { licence: 'LicenseRef-Android-SDK-License', scope: 'play' } } };
  const catalog = `[libraries]\nblockstore = { module = "${name}", version = "16" }\n`;
  const ok = tree({
    'android/gradle/libs.versions.toml': catalog,
    'android/app/build.gradle.kts': 'dependencies {\n    "playImplementation"(libs.blockstore)\n}\n',
  });
  assert.deepEqual(checkLicences(ok, table).errors, []);
  const leak = tree({
    'android/gradle/libs.versions.toml': catalog,
    'android/app/build.gradle.kts': 'dependencies {\n    implementation(libs.blockstore)\n}\n',
  });
  const { errors } = checkLicences(leak, table);
  assert.equal(errors.length, 1);
  assert.ok(errors[0].includes('outside playImplementation'));
  // A test scope does not open the Play licence, and a Play scope does not open the test licences.
  const asTest = { ...table, packages: { [name]: { licence: 'LicenseRef-Android-SDK-License', scope: 'test' } } };
  assert.ok(checkLicences(tree({ 'android/gradle/libs.versions.toml': catalog }), asTest).errors[0].includes('not allowed'));
  const eplAsPlay = { ...table, testOnly: ['EPL-1.0'], packages: { [name]: { licence: 'EPL-1.0', scope: 'play' } } };
  assert.ok(checkLicences(ok, eplAsPlay).errors[0].includes('not allowed'));
});

test('catalog parser reads the three library forms and skips plugins', () => {
  const libs = catalogLibraries(
    '[libraries]\na = "g.a:x:1"\nb = { module = "g.b:y", version.ref = "v" } # c\nc = { group = "g.c", name = "z", version = "2" }\n[plugins]\nd = { id = "p", version = "1" }\n',
  );
  assert.deepEqual(libs, ['g.a:x', 'g.b:y', 'g.c:z']);
  assert.deepEqual(swiftPins('{"pins":[{"identity":"A"}],"version":3}'), ['a']);
});

// Headers

test('headers pass a file with the header and skip generated folders', () => {
  const root = tree({
    'ios/Bipe/App.swift': H + 'import SwiftUI\n',
    'android/app/src/main/kotlin/Main.kt': H + 'package bipe\n',
    'ios/Bipe/Generated/Strings.swift': '// generated by bipe-shared\n',
  });
  assert.deepEqual(checkHeaders(root).errors, []);
});

test('headers fail a file without the header', () => {
  const root = tree({ 'ios/Bipe/App.swift': 'import SwiftUI\n', 'android/Main.kt': HEADER.slice(0, 2).join('\n') + '\n' });
  assert.equal(checkHeaders(root).errors.length, 2);
});

test('headers accept the header after the swift-tools-version line of a Package.swift', () => {
  const root = tree({
    'ios/BipeKit/Package.swift': '// swift-tools-version:5.9\n' + H + 'import PackageDescription\n',
    'ios/Other/Package.swift': '// swift-tools-version:5.9\nimport PackageDescription\n',
  });
  const { errors } = checkHeaders(root);
  assert.equal(errors.length, 1);
  assert.ok(errors[0].startsWith('ios/Other/Package.swift'));
});

// Strings

test('strings pass generated strings, symbols and generated folders', () => {
  const root = tree({
    'ios/Bipe/View.swift': H + 'Text(Strings.chatsTitle)\nText("")\nText("•")\nText("\\(count)")\n// Text("Hello")\n.navigationTitle(L10n.title)\n',
    'android/View.kt': H + 'Text(stringResource(R.string.title))\nText(text = "$count")\nText("${a} · ${b}")\n',
    'ios/Bipe/Generated/Strings.swift': 'Text("Hello")\n',
  });
  assert.deepEqual(checkStrings(root).errors, []);
});

test('strings fail literals in SwiftUI and Compose', () => {
  const root = tree({
    'ios/Bipe/View.swift': H + 'Text("Olá")\nButton("Send") { send() }\nLabel("Chats", image: "x")\n.navigationTitle("Chats")\n',
    'android/View.kt': H + 'Text("Olá")\nText(text = "Enviar")\n',
  });
  assert.equal(checkStrings(root).errors.length, 6);
  assert.equal(isUserText('\\(n) itens'), true);
  assert.deepEqual(findLiterals('MyText("x")\nfoo.Text("y")\n', 'swift'), []);
});

// Provenance

test('provenance finds the line', () => {
  assert.equal(provenanceLine('Fixes x\n\nProvenance: ADR 0144\n'), 'ADR 0144');
});

test('provenance fails without the line or with an empty line', () => {
  assert.equal(provenanceLine('Fixes x\n'), null);
  assert.equal(provenanceLine('Provenance:   \n'), null);
  assert.equal(provenanceLine(' Provenance: indented\n'), null);
  assert.equal(provenanceLine(undefined), null);
});

test('issue line: closing keyword, part of, no issue', () => {
  assert.deepEqual(issueLine('Fixes bipe-chat/bipe#777.\n'), { kind: 'fixes', issue: 777 });
  assert.deepEqual(issueLine('Text\ncloses bipe-chat/bipe#12 and more'), { kind: 'fixes', issue: 12 });
  assert.deepEqual(issueLine('Part of bipe-chat/bipe#673. Spec: bipe-chat/bipe-shared#255.'), { kind: 'part', issue: 673 });
  assert.deepEqual(issueLine('No issue: build fix after #230\n'), { kind: 'none', reason: 'build fix after #230' });
  assert.deepEqual(issueLine('', 'Regenerate from bipe-shared#256'), { kind: 'generated' });
});

test('issue line fails on a bare mention, another repo or an empty reason', () => {
  assert.equal(issueLine('bipe-chat/bipe#853. Spec: bipe-chat/bipe-shared#252.'), null);
  assert.equal(issueLine('Fixes bipe-chat/bipe-shared#255'), null);
  assert.equal(issueLine('Fixes #777'), null);
  assert.equal(issueLine('No issue:   \n'), null);
  assert.equal(issueLine(undefined, 'Stickers (bipe#838)'), null);
});

// Similarity (CSV evaluation; the JPlag run itself is covered by the CI self-test)

const ours = flatNames(['ios/Bipe/A.swift', 'ios/Bipe/B.swift', 'ios/Bipe/Tiny.swift'], 'o');
const theirs = flatNames(['ElementX/Sources/X.swift'], 't');
const csv = (rows) =>
  parseCsv(['submissionName1,submissionName2,averageSimilarity,maxSimilarity', ...rows].join('\r\n') + '\r\n');

test('similarity passes pairs under the threshold', () => {
  const r = evaluate(csv(['ours/o00001_A.swift,theirs/t00001_X.swift,0.1,0.2', 'ours/o00002_B.swift,theirs/t00001_X.swift,0.3,0.4']), ours, theirs);
  assert.deepEqual(r.failures, []);
  assert.deepEqual(r.warnings, []);
  assert.deepEqual(r.notCompared, ['ios/Bipe/Tiny.swift']);
});

test('similarity fails a pair above the threshold and warns on max', () => {
  const r = evaluate(
    csv([
      'theirs/t00001_X.swift,ours/o00001_A.swift,0.75,0.9',
      'ours/o00002_B.swift,theirs/t00001_X.swift,0.3,0.6',
      'ours/o00001_A.swift,ours/o00002_B.swift,0.99,0.99',
      '"ours/o00003_Tiny.swift",theirs/t00001_X.swift,0.0,0.0',
    ]),
    ours,
    theirs,
  );
  // No token counts: a pair above the threshold fails.
  assert.deepEqual(r.failures, [{ ours: 'ios/Bipe/A.swift', theirs: 'ElementX/Sources/X.swift', avg: 0.75, max: 0.9, matched: Infinity }]);
  assert.equal(r.warnings.length, 1);
  assert.deepEqual(r.notCompared, []);
});

test('similarity warns, but does not fail, a pair above the threshold with few matched tokens', () => {
  const rows = csv(['ours/o00001_A.swift,theirs/t00001_X.swift,0.55,0.7', 'ours/o00002_B.swift,theirs/t00001_X.swift,0.6,0.8']);
  const tokens = new Map([['o00001_A.swift', 49], ['o00002_B.swift', 300], ['t00001_X.swift', 120]]);
  const r = evaluate(rows, ours, theirs, undefined, tokens);
  // A: 0.55 * (49 + 120) / 2 = 46 matched tokens. B: 0.6 * (300 + 120) / 2 = 126.
  assert.deepEqual(r.failures.map((p) => [p.ours, p.matched]), [['ios/Bipe/B.swift', 126]]);
  assert.deepEqual(r.warnings.map((p) => [p.ours, p.matched]), [['ios/Bipe/A.swift', 46]]);
});

test('similarity reads token counts from the JPlag file index', () => {
  const index = {
    fileIndexes: {
      'ours_o00001_A.swift': { 'ours_o00001_A.swift/ours_o00001_A.swift': { tokenCount: 40 } },
      't00002_X.swift': { 'x/a': { tokenCount: 10 }, 'x/b': { tokenCount: 5 } },
    },
  };
  assert.deepEqual([...tokenCounts(index)], [['o00001_A.swift', 40], ['t00002_X.swift', 15]]);
  assert.equal(matchedTokens(1, 100, 100), 100);
  assert.equal(matchedTokens(0.9, undefined, 100), Infinity);
});

test('similarity rejects an unknown CSV header', () => {
  assert.throws(() => evaluate([['a', 'b']], ours, theirs));
});

// SDK version

const SDK_FILES = {
  'macos/project.yml': 'packages:\n  MatrixRustSDK:\n    url: https://github.com/matrix-org/matrix-rust-components-swift\n    exactVersion: 26.08.11\n',
  'sdk-version': '26.08.11\n',
  'ios/project.yml':
    'packages:\n  MatrixRustSDK:\n    url: https://github.com/matrix-org/matrix-rust-components-swift\n    exactVersion: 26.08.11\n  BipeKit:\n    path: BipeKit\n',
  'ios/Package.resolved': JSON.stringify({
    pins: [{ identity: 'matrix-rust-components-swift', state: { revision: 'abc', version: '26.08.11' } }],
    version: 2,
  }),
  'android/gradle/libs.versions.toml': '[versions]\nmatrix-rust-sdk = "26.08.11"\n\n[libraries]\nsdk = { module = "org.matrix.rustcomponents:sdk-android", version.ref = "matrix-rust-sdk" }\n',
};

test('sdk-version passes when every pin equals sdk-version', () => {
  assert.deepEqual(checkSdkVersion(tree(SDK_FILES)).errors, []);
});

test('macOS cannot bypass the dependency deny-list or SDK pin', () => {
  const root = tree({
    ...SDK_FILES,
    'macos/project.yml': 'packages:\n  MatrixRustSDK:\n    url: https://github.com/matrix-org/matrix-rust-components-swift\n    exactVersion: 1.0.0\n  Forbidden:\n    url: https://github.com/element-hq/compound-ios\n',
  });
  assert.ok(checkSdkVersion(root).errors.some((error) => error.startsWith('macos/project.yml:')));
  assert.ok(checkDenyList(root).errors.some((error) => error.startsWith('macos/project.yml:')));
});

test('sdk-version fails on a different pin and on a missing file', () => {
  const { 'ios/Package.resolved': _resolved, ...rest } = SDK_FILES;
  const root = tree({ ...rest, 'android/gradle/libs.versions.toml': '[versions]\nmatrix-rust-sdk = "26.10.20"\n' });
  const { errors } = checkSdkVersion(root);
  assert.equal(errors.length, 2);
  assert.ok(errors.some((e) => e.includes('26.10.20')));
  assert.ok(errors.some((e) => e.startsWith('ios/Package.resolved is missing')));
});

test('sdk-version fails without the sdk-version file', () => {
  assert.equal(checkSdkVersion(tree({})).errors.length, 1);
});

test('sdk-version parsers read each pin form', () => {
  assert.equal(projectPin(SDK_FILES['ios/project.yml']), '26.08.11');
  assert.equal(projectPin('packages:\n  Other:\n    exactVersion: 1.0\n'), null);
  assert.equal(resolvedPin(SDK_FILES['ios/Package.resolved']), '26.08.11');
  assert.equal(catalogPin('[libraries]\nmatrix-rust-sdk = "1"\n[versions]\nmatrix-rust-sdk = "2" # pin\n'), '2');
});

test('asc token is an ES256 JWT that the public key verifies', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const key = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const jwt = token({ keyId: 'KEY1', issuerId: 'issuer', key, now: 1000 });
  const [h, p, s] = jwt.split('.');
  assert.deepEqual(JSON.parse(Buffer.from(h, 'base64url')), { alg: 'ES256', kid: 'KEY1', typ: 'JWT' });
  assert.deepEqual(JSON.parse(Buffer.from(p, 'base64url')), { iss: 'issuer', iat: 1000, exp: 2200, aud: 'appstoreconnect-v1' });
  const ok = verify('sha256', Buffer.from(`${h}.${p}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url'));
  assert.ok(ok);
});

test('asc exact ignores prefix matches', () => {
  const rows = [{ attributes: { identifier: 'chat.bipe.app.nse' } }, { attributes: { identifier: 'chat.bipe.app' } }];
  assert.equal(exact(rows, 'identifier', 'chat.bipe.app'), rows[1]);
  assert.equal(exact(rows, 'identifier', 'chat.bipe'), null);
});

test('asc sameSerial ignores case and leading zeros', () => {
  assert.ok(sameSerial('105a9943', '00105A9943'));
  assert.ok(!sameSerial('105A9943', '105A9944'));
  assert.ok(!sameSerial('', ''));
  assert.ok(!sameSerial(undefined, '0'));
});

test('asc export options sign manually with the CI profiles', () => {
  const adhoc = exportOptions('adhoc');
  assert.match(adhoc, /<key>method<\/key><string>release-testing<\/string>/);
  assert.match(adhoc, /<key>signingStyle<\/key><string>manual<\/string>/);
  assert.match(adhoc, /<key>chat\.bipe\.app\.shareextension<\/key><string>Bipe CI Ad Hoc chat\.bipe\.app\.shareextension<\/string>/);
  assert.doesNotMatch(adhoc, /destination<\/key><string>upload/);
  const upload = exportOptions('appstore');
  assert.match(upload, /<key>destination<\/key><string>upload<\/string>/);
  assert.match(upload, new RegExp(profileName('appstore', 'chat.bipe.app.nse').replace(/\./g, '\\.')));
});

// A fake App Store Connect API: records the calls, answers from fixed rows.
function fakeAsc({ certs, devices = [{ id: 'D1', attributes: { name: 'iPhone', deviceClass: 'IPHONE' } }], oldProfiles = [] }) {
  const calls = [];
  let n = 0;
  const call = async (method, path, body) => {
    calls.push({ method, path, body });
    const p = path.split('?')[0];
    if (method === 'GET' && p === '/v1/certificates') return { data: certs };
    if (method === 'GET' && p === '/v1/devices') return { data: devices };
    if (method === 'GET' && p === '/v1/bundleIds') {
      const identifier = decodeURIComponent(path.match(/identifier\]=([^&]+)/)[1]);
      return { data: [{ id: `B-${identifier}`, attributes: { identifier } }] };
    }
    if (method === 'GET' && p.endsWith('/bundleIdCapabilities')) {
      return { data: ['APP_GROUPS', 'PUSH_NOTIFICATIONS', 'ASSOCIATED_DOMAINS'].map((t) => ({ attributes: { capabilityType: t } })) };
    }
    if (method === 'GET' && p === '/v1/profiles') {
      const name = decodeURIComponent(path.match(/name\]=([^&]+)/)[1]);
      return { data: oldProfiles.filter((r) => r.attributes.name.startsWith(name)) };
    }
    if (method === 'DELETE') return {};
    if (method === 'POST' && p === '/v1/profiles') {
      n += 1;
      return { data: { id: `P${n}`, attributes: { uuid: `uuid-${n}`, profileContent: Buffer.from(`profile ${n}`).toString('base64') } } };
    }
    throw new Error(`unexpected ${method} ${path}`);
  };
  return { call, calls };
}

test('asc signing makes six profiles for the given certificate and never makes a certificate', async () => {
  const certs = [
    { id: 'C-old', attributes: { serialNumber: '0AAA', certificateType: 'DISTRIBUTION' } },
    { id: 'C-dist', attributes: { serialNumber: '105A9943', certificateType: 'DISTRIBUTION', name: 'Apple Distribution' } },
  ];
  const oldProfiles = [
    { id: 'old-1', attributes: { name: 'Bipe CI Ad Hoc chat.bipe.app' } },
    // A prefix match of the app's name: only the NSE pass deletes it.
    { id: 'old-nse', attributes: { name: 'Bipe CI Ad Hoc chat.bipe.app.nse' } },
  ];
  const { call, calls } = fakeAsc({ certs, oldProfiles });
  const home = mkdtempSync(join(tmpdir(), 'bipe-asc-home-'));
  const outDir = mkdtempSync(join(tmpdir(), 'bipe-asc-out-'));
  const envFile = join(outDir, 'env');
  writeFileSync(envFile, '');
  await signing(call, '0105a9943', { home, outDir, env: { GITHUB_ENV: envFile } });

  assert.ok(!calls.some((c) => c.method === 'POST' && c.path.startsWith('/v1/certificates')));
  const made = calls.filter((c) => c.method === 'POST' && c.path === '/v1/profiles').map((c) => c.body.data);
  assert.equal(made.length, 6);
  assert.ok(made.every((d) => d.relationships.certificates.data[0].id === 'C-dist'));
  assert.deepEqual(made.filter((d) => d.attributes.profileType === 'IOS_APP_ADHOC').map((d) => d.relationships.devices.data), [[{ type: 'devices', id: 'D1' }], [{ type: 'devices', id: 'D1' }], [{ type: 'devices', id: 'D1' }]]);
  assert.ok(made.filter((d) => d.attributes.profileType === 'IOS_APP_STORE').every((d) => !d.relationships.devices));
  const order = calls.map((c) => `${c.method} ${c.method === 'POST' ? c.body.data.attributes.name : c.path}`);
  assert.deepEqual(order.filter((c) => c.startsWith('DELETE')), ['DELETE /v1/profiles/old-1', 'DELETE /v1/profiles/old-nse']);
  assert.ok(order.indexOf('DELETE /v1/profiles/old-nse') > order.indexOf('POST Bipe CI Ad Hoc chat.bipe.app'));
  assert.ok(order.indexOf('DELETE /v1/profiles/old-nse') < order.indexOf('POST Bipe CI Ad Hoc chat.bipe.app.nse'));

  assert.equal(readdirSync(join(home, 'Library/Developer/Xcode/UserData/Provisioning Profiles')).length, 6);
  assert.equal(readdirSync(join(home, 'Library/MobileDevice/Provisioning Profiles')).length, 6);
  assert.match(readFileSync(join(outDir, 'adhoc.plist'), 'utf8'), /release-testing/);
  assert.match(readFileSync(join(outDir, 'upload.plist'), 'utf8'), /app-store-connect/);
  assert.equal(readFileSync(envFile, 'utf8'), [
    'BIPE_CI_PROFILE_APP=Bipe CI App Store chat.bipe.app',
    'BIPE_CI_PROFILE_NSE=Bipe CI App Store chat.bipe.app.nse',
    'BIPE_CI_PROFILE_SHARE=Bipe CI App Store chat.bipe.app.shareextension',
    '',
  ].join('\n'));
});

test('asc signing fails without the certificate or without devices', async () => {
  const cert = { id: 'C', attributes: { serialNumber: '1', certificateType: 'DISTRIBUTION' } };
  const home = mkdtempSync(join(tmpdir(), 'bipe-asc-home-'));
  await assert.rejects(signing(fakeAsc({ certs: [cert] }).call, '2', { home, outDir: home, env: {} }), /no distribution certificate/);
  await assert.rejects(signing(fakeAsc({ certs: [cert], devices: [] }).call, '1', { home, outDir: home, env: {} }), /no enabled iOS devices/);
});

test('asc signing leaves out devices whose class an iOS ad hoc profile refuses (bipe-chat/bipe#1653)', async () => {
  const cert = { id: 'C', attributes: { serialNumber: '105A9943', certificateType: 'DISTRIBUTION' } };
  const devices = [
    { id: 'D1', attributes: { name: 'iPhone', deviceClass: 'IPHONE' } },
    { id: 'D2', attributes: { name: 'Vision', deviceClass: 'APPLE_VISION_PRO' } },
    { id: 'D3', attributes: { name: 'iPad', deviceClass: 'IPAD' } },
    { id: 'D4', attributes: { name: 'Old iPod', deviceClass: 'IPOD' } },
    { id: 'D5', attributes: { name: 'No class' } },
  ];
  const { call, calls } = fakeAsc({ certs: [cert], devices });
  const home = mkdtempSync(join(tmpdir(), 'bipe-asc-home-'));
  const outDir = mkdtempSync(join(tmpdir(), 'bipe-asc-out-'));
  const lines = [];
  const log = console.log;
  console.log = (line) => lines.push(String(line));
  try {
    await signing(call, '105A9943', { home, outDir, env: {} });
  } finally {
    console.log = log;
  }
  const adhoc = calls.filter((c) => c.method === 'POST' && c.body.data.attributes.profileType === 'IOS_APP_ADHOC');
  assert.equal(adhoc.length, 3);
  for (const c of adhoc) assert.deepEqual(c.body.data.relationships.devices.data.map((d) => d.id), ['D1', 'D3', 'D4']);
  assert.deepEqual(lines.filter((l) => l.includes('left out')), [
    'ad hoc profiles: left out Vision (class APPLE_VISION_PRO)',
    'ad hoc profiles: left out No class (class unknown)',
  ]);
  assert.ok(lines.includes('devices: 3'));
});

test('asc signing fails when no device has a class an iOS ad hoc profile accepts (bipe-chat/bipe#1653)', async () => {
  const cert = { id: 'C', attributes: { serialNumber: '105A9943', certificateType: 'DISTRIBUTION' } };
  const devices = [{ id: 'D2', attributes: { name: 'Vision', deviceClass: 'APPLE_VISION_PRO' } }];
  const { call, calls } = fakeAsc({ certs: [cert], devices });
  const home = mkdtempSync(join(tmpdir(), 'bipe-asc-home-'));
  const log = console.log;
  console.log = () => {};
  try {
    await assert.rejects(signing(call, '105A9943', { home, outDir: home, env: {} }), /no enabled iOS device of a class an ad hoc profile accepts \(1 left out\)/);
  } finally {
    console.log = log;
  }
  assert.ok(!calls.some((c) => c.method === 'POST'));
});

test('asc certificates lists development certificates only', async () => {
  const rows = [
    { attributes: { certificateType: 'DEVELOPMENT', name: 'Created via API', expirationDate: '2027-10-22T23:00:00.000+00:00' } },
    { attributes: { certificateType: 'DISTRIBUTION', name: 'Apple Distribution' } },
  ];
  const log = console.log;
  console.log = () => {};
  try {
    const dev = await certificates(async () => ({ data: rows }));
    assert.equal(dev.length, 1);
  } finally {
    console.log = log;
  }
});

test('asc store-ids reads the fork store app only and changes nothing', async () => {
  const calls = [];
  const rows = {
    '/v1/bundleIds?filter[identifier]=chat.bipe.app&limit=200': [
      { id: 'B1', attributes: { identifier: 'chat.bipe.app', name: 'Bipe' } },
      { id: 'B2', attributes: { identifier: 'chat.bipe.app.nse', name: 'Bipe NSE' } },
      { id: 'B3', attributes: { identifier: 'chat.bipe.app.dev', name: 'Bipe Chat' } },
      { id: 'B4', attributes: { identifier: 'chat.bipe.app.dev.nse', name: 'Bipe Chat NSE' } },
      { id: 'B5', attributes: { identifier: 'chat.bipe.appother', name: 'Other' } },
    ],
    '/v1/bundleIds/B1/bundleIdCapabilities': [{ attributes: { capabilityType: 'PUSH_NOTIFICATIONS' } }, { attributes: { capabilityType: 'APP_GROUPS' } }],
    '/v1/bundleIds/B2/bundleIdCapabilities': [{ attributes: { capabilityType: 'APP_GROUPS' } }],
    '/v1/apps?filter[bundleId]=chat.bipe.app': [
      { id: 'A0', attributes: { bundleId: 'chat.bipe.app.dev', name: 'Bipe Chat', sku: 'bipe-chat' } },
      { id: 'A1', attributes: { bundleId: 'chat.bipe.app', name: 'Bipe', sku: 'bipe' } },
    ],
    '/v1/builds?filter[app]=A1&sort=-uploadedDate&limit=200': [{ attributes: { version: '207' } }, { attributes: { version: '1024' } }, { attributes: { version: 'x' } }],
    '/v1/apps/A1/appStoreVersions?limit=10': [{ attributes: { versionString: '1.4', appStoreState: 'READY_FOR_SALE' } }],
  };
  const call = async (method, path) => {
    calls.push(`${method} ${path}`);
    if (!(path in rows)) throw new Error(`unexpected ${method} ${path}`);
    return { data: rows[path] };
  };
  const dir = mkdtempSync(join(tmpdir(), 'bipe-asc-summary-'));
  const summary = join(dir, 'summary.md');
  const log = console.log;
  console.log = () => {};
  try {
    const report = await storeIds(call, { summary });
    assert.deepEqual(report.bundleIds.map((b) => b.identifier), ['chat.bipe.app', 'chat.bipe.app.nse']);
    assert.deepEqual(report.bundleIds[0].capabilities, ['APP_GROUPS', 'PUSH_NOTIFICATIONS']);
    assert.deepEqual(report.app, { id: 'A1', name: 'Bipe', sku: 'bipe' });
    assert.equal(report.lastBuild, 1024);
    assert.deepEqual(report.versions, ['1.4 (READY_FOR_SALE)']);
    assert.ok(calls.every((c) => c.startsWith('GET ')));
    assert.match(readFileSync(summary, 'utf8'), /Last build number: 1024/);
  } finally {
    console.log = log;
  }
});

test('asc store set signs chat.bipe.app with App Store and ad hoc profiles and changes no bundle ID', async () => {
  const cert = { id: 'C', attributes: { serialNumber: '105A9943', certificateType: 'DISTRIBUTION' } };
  const { call, calls } = fakeAsc({ certs: [cert] });
  const home = mkdtempSync(join(tmpdir(), 'bipe-asc-home-'));
  const outDir = mkdtempSync(join(tmpdir(), 'bipe-asc-out-'));
  const envFile = join(outDir, 'env');
  writeFileSync(envFile, '');
  const log = console.log;
  console.log = () => {};
  try {
    await signing(call, '105A9943', { home, outDir, env: { GITHUB_ENV: envFile }, set: idSet('store') });
  } finally {
    console.log = log;
  }
  const writes = calls.filter((c) => c.method !== 'GET');
  assert.ok(writes.every((c) => c.path.startsWith('/v1/profiles')), 'only profiles change');
  const made = writes.filter((c) => c.method === 'POST').map((c) => c.body.data.attributes);
  assert.deepEqual(made.map((a) => a.profileType), ['IOS_APP_STORE', 'IOS_APP_ADHOC', 'IOS_APP_STORE', 'IOS_APP_ADHOC', 'IOS_APP_STORE', 'IOS_APP_ADHOC']);
  assert.deepEqual(made.filter((a) => a.profileType === 'IOS_APP_STORE').map((a) => a.name), STORE.bundleIds.map((b) => `Bipe CI App Store ${b.identifier}`));
  assert.match(readFileSync(join(outDir, 'upload.plist'), 'utf8'), /<key>chat\.bipe\.app\.nse<\/key><string>Bipe CI App Store chat\.bipe\.app\.nse<\/string>/);
  assert.match(readFileSync(join(outDir, 'adhoc.plist'), 'utf8'), /Bipe CI Ad Hoc chat\.bipe\.app</);
  assert.equal(readFileSync(envFile, 'utf8'), [
    'BIPE_CI_PROFILE_APP=Bipe CI App Store chat.bipe.app',
    'BIPE_CI_PROFILE_NSE=Bipe CI App Store chat.bipe.app.nse',
    'BIPE_CI_PROFILE_SHARE=Bipe CI App Store chat.bipe.app.shareextension',
    '',
  ].join('\n'));
});

test('asc bench set makes one ad hoc profile and archives with it (bipe-chat/bipe#1277 item 5)', async () => {
  const cert = { id: 'C', attributes: { serialNumber: '105A9943', certificateType: 'DISTRIBUTION' } };
  const { call, calls } = fakeAsc({ certs: [cert] });
  const home = mkdtempSync(join(tmpdir(), 'bipe-asc-home-'));
  const outDir = mkdtempSync(join(tmpdir(), 'bipe-asc-out-'));
  const envFile = join(outDir, 'env');
  writeFileSync(envFile, '');
  const log = console.log;
  console.log = () => {};
  try {
    await signing(call, '105A9943', { home, outDir, env: { GITHUB_ENV: envFile }, set: idSet('bench') });
  } finally {
    console.log = log;
  }
  assert.equal(idSet('bench'), BENCH);
  const made = calls.filter((c) => c.method === 'POST' && c.path === '/v1/profiles').map((c) => c.body.data.attributes);
  assert.deepEqual(made, [{ name: 'Bipe Core Bench CI Ad Hoc chat.bipe.core.bench', profileType: 'IOS_APP_ADHOC' }]);
  assert.match(readFileSync(join(outDir, 'adhoc.plist'), 'utf8'), /<key>chat\.bipe\.core\.bench<\/key><string>Bipe Core Bench CI Ad Hoc chat\.bipe\.core\.bench<\/string>/);
  assert.equal(readFileSync(envFile, 'utf8'), 'BIPE_CI_PROFILE_APP=Bipe Core Bench CI Ad Hoc chat.bipe.core.bench\n');
});

test('asc store set never registers a bundle ID or creates the app record', async () => {
  const calls = [];
  const call = async (method, path) => {
    calls.push(`${method} ${path}`);
    if (path.startsWith('/v1/bundleIds?')) return { data: [] };
    throw new Error(`unexpected ${method} ${path}`);
  };
  await assert.rejects(prepare(call, idSet('store')), /no bundle ID chat\.bipe\.app in team/);
  assert.ok(calls.every((c) => c.startsWith('GET ')));
  const withIds = async (method, path) => {
    calls.push(`${method} ${path}`);
    if (path.startsWith('/v1/bundleIds?')) {
      const identifier = decodeURIComponent(path.match(/identifier\]=([^&]+)/)[1]);
      return { data: [{ id: `B-${identifier}`, attributes: { identifier } }] };
    }
    if (path.startsWith('/v1/apps?')) return { data: [] };
    throw new Error(`unexpected ${method} ${path}`);
  };
  const log = console.log;
  const err = console.error;
  console.log = () => {};
  try {
    await assert.rejects(prepare(withIds, idSet('store')), /no App Store Connect app for chat\.bipe\.app/);
    console.error = () => {};
    assert.equal(await prepare(withIds, idSet('store'), { optional: true, summary: null }), null);
  } finally {
    console.error = err;
    console.log = log;
  }
  assert.ok(calls.every((c) => c.startsWith('GET ')));
  assert.throws(() => idSet('production'), /unknown ID set/);
});

test('version: build number is the base plus the commit count, above the highest build tag', async () => {
  const { parseVersionFile, highestTag, buildNumber } = await import('./version.mjs');
  assert.deepEqual(parseVersionFile('{"version": "1.0.2", "build": 12}'), { version: '1.0.2', base: 12 });
  assert.throws(() => parseVersionFile('{"version": "1.0", "build": 12}'));
  assert.throws(() => parseVersionFile('{"version": "1.0.2", "build": 0}'));
  assert.equal(highestTag(['builds/next/32', 'builds/next/132', 'v1', 'builds/next/x']), 132);
  assert.equal(highestTag([]), 0);
  assert.equal(buildNumber({ base: 12, commits: 129, tags: ['builds/next/132'] }), 141);
  assert.throws(() => buildNumber({ base: 12, commits: 120, tags: ['builds/next/132'] }), /not above/);
});

// External testing (bipe-chat/bipe#658).
function externalAsc({ appLocs = [], appReview = {}, storeLocs = [], storeReview = {}, groups = [], state = 'READY_FOR_BETA_SUBMISSION', buildLocs = [] }) {
  const calls = [];
  const bodies = {};
  const rows = {
    '/v1/apps?filter[bundleId]=chat.bipe.app': [{ id: 'N', attributes: { bundleId: 'chat.bipe.app' } }, { id: 'D', attributes: { bundleId: 'chat.bipe.app.dev' } }],
    '/v1/apps?filter[bundleId]=chat.bipe.app.dev': [{ id: 'S', attributes: { bundleId: 'chat.bipe.app.dev' } }],
    '/v1/apps/N/betaGroups?limit=200': groups,
    '/v1/apps/N/betaAppLocalizations?limit=50': appLocs,
    '/v1/apps/N/betaAppReviewDetail': { id: 'R', attributes: appReview },
    '/v1/apps/S/betaAppLocalizations?limit=50': storeLocs,
    '/v1/apps/S/betaAppReviewDetail': { id: 'RS', attributes: storeReview },
    '/v1/builds?filter[app]=N&filter[version]=300&limit=10': [{ id: 'B' }],
    '/v1/builds/B/buildBetaDetail': { attributes: { externalBuildState: state } },
    '/v1/builds/B/betaBuildLocalizations?limit=50': buildLocs,
  };
  const call = async (method, path, body) => {
    calls.push(`${method} ${path}`);
    bodies[`${method} ${path}`] = body;
    if (method === 'GET') {
      if (!(path in rows)) throw new Error(`unexpected GET ${path}`);
      return { data: rows[path] };
    }
    const attributes = body?.data?.attributes ?? {};
    if (path === '/v1/betaGroups') return { data: { id: 'G', attributes } };
    if (path === '/v1/betaAppReviewDetails/R') return { data: { id: 'R', attributes: { ...appReview, ...attributes } } };
    if (path === '/v1/betaAppLocalizations') return { data: { id: 'L', attributes } };
    return { data: { id: 'X', attributes } };
  };
  return { call, calls, bodies };
}

const quiet = async (fn) => {
  const log = console.log;
  const err = console.error;
  const out = [];
  console.log = (s) => out.push(String(s));
  console.error = (s) => out.push(String(s));
  try {
    return { result: await fn(), out: out.join('\n') };
  } finally {
    console.log = log;
    console.error = err;
  }
};

const CONTACT = { contactFirstName: 'Ana', contactLastName: 'Silva', contactPhone: '+5511999990000', contactEmail: 'ana@example.org', demoAccountRequired: true, demoAccountName: 'reviewer', demoAccountPassword: 'secret-demo' };

test('asc external without the variable only reads', async () => {
  const { call, calls } = externalAsc({ appReview: CONTACT });
  const { result, out } = await quiet(() => external(call, '300', { summary: null }));
  assert.ok(calls.every((c) => c.startsWith('GET ')));
  assert.equal(result.group, null);
  assert.match(out, /External testing: off/);
  assert.doesNotMatch(out, /secret-demo|ana@example\.org|99999/);
});

test('asc external copies the fork beta record (chat.bipe.app.dev) review details, makes the group and submits the build', async () => {
  const storeLocs = [{ id: 'SL', attributes: { locale: 'pt-BR', feedbackEmail: 'beta@example.org', description: 'fork text' } }];
  const { call, calls, bodies } = externalAsc({ storeLocs, storeReview: CONTACT });
  const { result, out } = await quiet(() => external(call, '300', { enable: true, summary: null, notes: '• Something new' }));
  const loc = bodies['POST /v1/betaAppLocalizations'].data.attributes;
  assert.equal(loc.feedbackEmail, 'beta@example.org');
  assert.equal(loc.description, 'fork text');
  assert.equal(loc.privacyPolicyUrl, BETA_TEXT.privacyPolicyUrl);
  // The API attribute is whatsNew, not whatToTest (bipe-chat/bipe#1630).
  assert.deepEqual(bodies['POST /v1/betaBuildLocalizations'].data.attributes, { locale: 'pt-BR', whatsNew: '• Something new' });
  assert.equal(bodies['PATCH /v1/betaAppReviewDetails/R'].data.attributes.demoAccountPassword, 'secret-demo');
  assert.equal(bodies['POST /v1/betaGroups'].data.attributes.publicLinkEnabled, false);
  assert.ok(calls.includes('POST /v1/betaGroups/G/relationships/builds'));
  assert.ok(calls.includes('POST /v1/betaAppReviewSubmissions'));
  assert.ok(!calls.some((c) => c.includes('/v1/apps/S/') && !c.startsWith('GET ')));
  assert.equal(result.state, 'WAITING_FOR_BETA_REVIEW');
  assert.deepEqual(result.missing, []);
  assert.doesNotMatch(out, /secret-demo|ana@example\.org|99999/);
});

test('asc external does not submit when review details are missing, and turns the public link on only', async () => {
  const groups = [{ id: 'G', attributes: { name: 'Testers', isInternalGroup: false, publicLinkEnabled: false } }];
  const { call, calls, bodies } = externalAsc({ groups });
  const { result } = await quiet(() => external(call, '300', { enable: true, publicLink: true, summary: null, notes: '• Something new' }));
  assert.equal(bodies['PATCH /v1/betaGroups/G'].data.attributes.publicLinkEnabled, true);
  assert.ok(!calls.includes('POST /v1/betaAppReviewSubmissions'));
  assert.ok(result.missing.includes('review contactEmail'));
  assert.ok(result.missing.includes('beta app feedbackEmail (pt-BR)'));
});

test('asc external replaces the fixed line of an internal build with the changelog notes (bipe-chat/bipe#1630)', async () => {
  const groups = [{ id: 'G', attributes: { name: 'Testers', isInternalGroup: false, publicLinkEnabled: false } }];
  const buildLocs = [{ id: 'BL', attributes: { locale: 'pt-BR', whatsNew: BETA_TEXT.whatToTest } }];
  const { call, calls, bodies } = externalAsc({ groups, buildLocs, appReview: CONTACT });
  const written = await quiet(() => external(call, '300', { enable: true, summary: null, notes: '• Something new' }));
  assert.deepEqual(bodies['PATCH /v1/betaBuildLocalizations/BL'].data.attributes, { whatsNew: '• Something new' });
  assert.ok(!calls.includes('POST /v1/betaBuildLocalizations'));
  assert.match(written.out, /What to Test for build 300: changelog notes, 15 characters/);
});

test('asc external writes no What to Test when the notes are already there (bipe-chat/bipe#1630)', async () => {
  const groups = [{ id: 'G', attributes: { name: 'Testers', isInternalGroup: false, publicLinkEnabled: false } }];
  const buildLocs = [{ id: 'BL', attributes: { locale: 'pt-BR', whatsNew: '• Something new' } }];
  const { call, calls } = externalAsc({ groups, buildLocs, appReview: CONTACT });
  await quiet(() => external(call, '300', { enable: true, summary: null, notes: '• Something new' }));
  assert.ok(!calls.some((c) => c.includes('betaBuildLocalizations') && !c.startsWith('GET ')));
});

test('asc external still submits when the notes are rejected (bipe-chat/bipe#1630)', async () => {
  const groups = [{ id: 'G', attributes: { name: 'Testers', isInternalGroup: false, publicLinkEnabled: false } }];
  const buildLocs = [{ id: 'BL', attributes: { locale: 'pt-BR', whatsNew: BETA_TEXT.whatToTest } }];
  const storeLocs = [{ id: 'SL', attributes: { locale: 'pt-BR', feedbackEmail: 'beta@example.org', description: 'd' } }];
  const { call: base, calls } = externalAsc({ groups, buildLocs, storeLocs, storeReview: CONTACT });
  const call = async (method, path, body) => {
    if (method === 'PATCH' && path === '/v1/betaBuildLocalizations/BL') {
      calls.push(`${method} ${path}`);
      throw new Error('PATCH /v1/betaBuildLocalizations/BL failed: 409');
    }
    return base(method, path, body);
  };
  const { result, out } = await quiet(() => external(call, '300', { enable: true, summary: null, notes: '• Something new' }));
  assert.ok(calls.includes('POST /v1/betaAppReviewSubmissions'));
  assert.equal(result.state, 'WAITING_FOR_BETA_REVIEW');
  assert.match(out, /What to Test for build 300 not set/);
});

test('asc distribute gives an internal build the fixed line and leaves an existing text alone (bipe-chat/bipe#1630)', async () => {
  const make = (buildLocs) => {
    const calls = [];
    const bodies = {};
    const rows = {
      '/v1/apps?filter[bundleId]=chat.bipe.app': [{ id: 'N', attributes: { bundleId: 'chat.bipe.app' } }],
      '/v1/builds?filter[app]=N&filter[version]=300&limit=10': [{ id: 'B', attributes: { processingState: 'VALID' } }],
      '/v1/apps/N/betaGroups?limit=200': [{ id: 'I', attributes: { name: 'Bipe team', isInternalGroup: true, hasAccessToAllBuilds: true } }],
      '/v1/builds/B/betaBuildLocalizations?limit=50': buildLocs,
    };
    const call = async (method, path, body) => {
      calls.push(`${method} ${path}`);
      bodies[`${method} ${path}`] = body;
      if (method === 'GET') {
        if (!(path in rows)) throw new Error(`unexpected GET ${path}`);
        return { data: rows[path] };
      }
      return { data: { id: 'BL', attributes: body.data.attributes } };
    };
    return { call, calls, bodies };
  };
  const fresh = make([]);
  await quiet(() => distribute(fresh.call, '300', { timeoutMs: 1000, pollMs: 1 }));
  assert.deepEqual(fresh.bodies['POST /v1/betaBuildLocalizations'].data.attributes, { locale: 'pt-BR', whatsNew: BETA_TEXT.whatToTest });
  // App Store Connect makes an empty pt-BR localization for every build: the fixed line fills it.
  const emptyText = make([{ id: 'BL', attributes: { locale: 'pt-BR', whatsNew: null } }]);
  const filled = await quiet(() => distribute(emptyText.call, '300', { timeoutMs: 1000, pollMs: 1 }));
  assert.deepEqual(emptyText.bodies['PATCH /v1/betaBuildLocalizations/BL'].data.attributes, { whatsNew: BETA_TEXT.whatToTest });
  assert.match(filled.out, /empty text set to the fixed line/);
  const existing = make([{ id: 'BL', attributes: { locale: 'pt-BR', whatsNew: 'already there' } }]);
  await quiet(() => distribute(existing.call, '300', { timeoutMs: 1000, pollMs: 1 }));
  assert.ok(!existing.calls.some((c) => !c.startsWith('GET ')));
});

test('asc trimNotes keeps the newest lines within the limit (bipe-chat/bipe#1630)', () => {
  const notes = ['newest', 'middle', 'oldest'].join('\n');
  assert.equal(trimNotes(notes, 13), 'newest\nmiddle');
  assert.equal(trimNotes(notes, 12), 'newest');
  assert.equal(trimNotes('x'.repeat(20), 5), 'xxxxx');
  assert.equal(trimNotes('', 10), '');
  assert.equal(trimNotes('a\n\n  \nb', 10), 'a\nb');
});

test('asc tester notes keep only iOS updates, newest first across kinds (bipe-chat/bipe#1692)', () => {
  const u = (id, date, kind, platforms, body) => ({ id, date, kind, platforms, body });
  const notes = iosNotes([
    u('2026-12-01-old-new', '2026-12-01', 'new', ['ios'], '**Old feature**'),
    u('2026-12-01-mac', '2026-12-01', 'new', ['mac'], '**Mac only**'),
    u('2026-12-10-fix', '2026-12-10', 'fixed', ['ios', 'android'], '**New fix** It works now.'),
  ]);
  assert.equal(notes, '• New fix. It works now.\n• Old feature.');
  assert.ok(!/Mac only/.test(notes));
});

test('asc external notes come from the unreleased updates and fit the field (bipe-chat/bipe#1692)', () => {
  const notes = externalNotes();
  assert.ok(notes.length > 0 && notes.length <= WHATS_NEW_LIMIT);
  assert.equal(notes, trimNotes(changelogNotes()) || BETA_TEXT.whatToTest);
});

test('asc beta set is the fork TestFlight app and is never changed', () => {
  assert.equal(idSet('beta'), BETA);
  assert.deepEqual(BETA.bundleIds.map((b) => b.identifier), ['chat.bipe.app.dev', 'chat.bipe.app.dev.nse', 'chat.bipe.app.dev.shareextension']);
  assert.equal(BETA.manage, false);
  assert.deepEqual(BETA.kinds, ['appstore', 'adhoc']);
  assert.deepEqual(STORE.kinds, ['appstore', 'adhoc']);
});

test('asc external on the beta set uses its own external group and copies nothing from itself', async () => {
  const calls = [];
  const rows = {
    '/v1/apps?filter[bundleId]=chat.bipe.app.dev': [{ id: 'S', attributes: { bundleId: 'chat.bipe.app.dev' } }],
    '/v1/apps?filter[bundleId]=chat.bipe.app': [{ id: 'S', attributes: { bundleId: 'chat.bipe.app.dev' } }],
    '/v1/apps/S/betaGroups?limit=200': [{ id: 'I', attributes: { name: 'Equipe', isInternalGroup: true } }, { id: 'A', attributes: { name: 'Amigos', isInternalGroup: false, publicLinkEnabled: true, publicLink: 'https://testflight.apple.com/join/x' } }],
    '/v1/apps/S/betaAppLocalizations?limit=50': [{ id: 'L', attributes: { locale: 'pt-BR', description: 'd', feedbackEmail: 'f@example.org', privacyPolicyUrl: 'https://bipe.chat/privacidade/' } }],
    '/v1/apps/S/betaAppReviewDetail': { id: 'R', attributes: CONTACT },
    '/v1/builds?filter[app]=S&filter[version]=300&limit=10': [{ id: 'B' }],
    '/v1/builds/B/buildBetaDetail': { attributes: { externalBuildState: 'READY_FOR_BETA_SUBMISSION' } },
    '/v1/builds/B/betaBuildLocalizations?limit=50': [{ id: 'BL', attributes: { locale: 'pt-BR', whatsNew: 'x' } }],
  };
  const call = async (method, path) => {
    calls.push(`${method} ${path}`);
    if (method === 'GET') {
      if (!(path in rows)) throw new Error(`unexpected GET ${path}`);
      return { data: rows[path] };
    }
    return { data: {} };
  };
  const { result, out } = await quiet(() => external(call, '300', { set: BETA, enable: true, summary: null, notes: 'x' }));
  assert.deepEqual(calls.filter((c) => !c.startsWith('GET ')), ['POST /v1/betaGroups/A/relationships/builds', 'POST /v1/betaAppReviewSubmissions']);
  assert.equal(result.group.attributes.name, 'Amigos');
  assert.match(out, /public link https:\/\/testflight\.apple\.com\/join\/x/);
  assert.doesNotMatch(out, /secret-demo|ana@example\.org/);
});

test('asc external still submits when What to Test is rejected', async () => {
  const storeLocs = [{ id: 'SL', attributes: { locale: 'pt-BR', feedbackEmail: 'beta@example.org', description: 'd' } }];
  const { call: base, calls } = externalAsc({ storeLocs, storeReview: CONTACT });
  const call = async (method, path, body) => {
    if (method === 'POST' && path === '/v1/betaBuildLocalizations') {
      calls.push(`${method} ${path}`);
      throw new Error('POST /v1/betaBuildLocalizations failed: 409');
    }
    return base(method, path, body);
  };
  const { result } = await quiet(() => external(call, '300', { enable: true, summary: null, notes: '• Something new' }));
  assert.ok(calls.includes('POST /v1/betaAppReviewSubmissions'));
  assert.equal(result.state, 'WAITING_FOR_BETA_REVIEW');
});

test('cargoPackages reads third-party packages once and skips workspace members', () => {
  const lock = [
    'version = 4',
    '[[package]]\nname = "bipe-core"\nversion = "0.0.0"\ndependencies = [\n "serde_json",\n]',
    '[[package]]\nname = "serde_json"\nversion = "1.0.0"\nsource = "registry+https://github.com/rust-lang/crates.io-index"',
    '[[package]]\nname = "serde_json"\nversion = "2.0.0"\nsource = "registry+https://github.com/rust-lang/crates.io-index"',
    '[[package]]\nname = "uniffi"\nversion = "0.31.0"\nsource = "git+https://github.com/mozilla/uniffi-rs.git?rev=e5f4821#e5f4821"',
  ].join('\n\n');
  assert.deepEqual(cargoPackages(lock), ['serde_json', 'uniffi']);
});
