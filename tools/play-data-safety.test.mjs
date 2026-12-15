// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: APP-STORE-PERMISSION.md (AGPL section 7)
// Copyright 2026 Bipe contributors

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TEMPLATE, TYPES, buildDataSafety, dataSafetyCsv, parseCsv, parsePrivacyTable, sendDataSafety, serializeCsv } from './play-data-safety.mjs';

const TABLE = `| Data type | Collected | Linked to the person | Purpose | data.json item |
|---|---|---|---|---|
| Email Address | Yes, optional | Yes | App Functionality | recovery-email |
| Precise Location | Yes, only when the person shares a location | Yes | App Functionality | messages |
| User ID | Yes | Yes | App Functionality, Analytics | account, app-growth |
| Photos or Videos | Yes | No | App Functionality | media |
`;

const answers = (rows) => new Map(rows.filter((r) => r[2] !== '').map((r) => [`${r[0]}|${r[1]}`, r[2]]));

test('csv round trip keeps quotes, commas and newlines', () => {
  const rows = [['a', 'b,c', 'd"e'], ['x\ny', '', 'z']];
  assert.deepEqual(parseCsv(serializeCsv(rows)), rows);
});

test('the template is the Play export: 5 columns, no answers, every mapped data type present', () => {
  const rows = parseCsv(readFileSync(TEMPLATE, 'utf8'));
  assert.equal(rows[0].length, 5);
  assert.ok(rows.slice(1).every((r) => r.length === 5 && r[2] === ''));
  const ids = new Set(rows.map((r) => r[1]));
  for (const { play } of Object.values(TYPES)) for (const id of play) assert.ok(ids.has(id), id);
});

test('the privacy table parses to types and purposes', () => {
  assert.deepEqual(parsePrivacyTable(TABLE).map((r) => [r.type, r.purposes]), [
    ['Email Address', ['App Functionality']],
    ['Precise Location', ['App Functionality']],
    ['User ID', ['App Functionality', 'Analytics']],
    ['Photos or Videos', ['App Functionality']],
  ]);
  assert.throws(() => parsePrivacyTable('no table here'), /no table rows/);
});

test('answers: fixed rows, a data type per table row, purposes and user control from the table', () => {
  const a = answers(buildDataSafety(parseCsv(readFileSync(TEMPLATE, 'utf8')), parsePrivacyTable(TABLE)));
  assert.equal(a.get('PSL_DATA_COLLECTION_COLLECTS_PERSONAL_DATA|'), 'true');
  assert.equal(a.get('PSL_DATA_COLLECTION_ENCRYPTED_IN_TRANSIT|'), 'true');
  assert.equal(a.get('PSL_SUPPORT_DATA_DELETION_BY_USER|DATA_DELETION_YES'), 'true');
  assert.equal(a.get('PSL_DATA_TYPES_PERSONAL|PSL_EMAIL'), 'true');
  assert.equal(a.get('PSL_DATA_TYPES_PERSONAL|PSL_USER_ACCOUNT'), 'true');
  assert.equal(a.get('PSL_DATA_TYPES_PHOTOS_AND_VIDEOS|PSL_PHOTOS'), 'true');
  assert.equal(a.get('PSL_DATA_TYPES_PHOTOS_AND_VIDEOS|PSL_VIDEOS'), 'true');
  assert.equal(a.get('PSL_DATA_TYPES_FINANCIAL|PSL_PURCHASE_HISTORY'), undefined);
  const u = 'PSL_DATA_USAGE_RESPONSES:PSL_USER_ACCOUNT';
  assert.equal(a.get(`${u}:DATA_USAGE_COLLECTION_PURPOSE|PSL_ANALYTICS`), 'true');
  assert.equal(a.get(`${u}:DATA_USAGE_COLLECTION_PURPOSE|PSL_APP_FUNCTIONALITY`), 'true');
  assert.equal(a.get(`${u}:DATA_USAGE_USER_CONTROL|PSL_DATA_USAGE_USER_CONTROL_REQUIRED`), 'true');
  const e = 'PSL_DATA_USAGE_RESPONSES:PSL_EMAIL';
  assert.equal(a.get(`${e}:DATA_USAGE_USER_CONTROL|PSL_DATA_USAGE_USER_CONTROL_OPTIONAL`), 'true');
  assert.equal(a.get(`${e}:DATA_USAGE_COLLECTION_PURPOSE|PSL_ANALYTICS`), undefined);
  assert.equal(a.get(`${e}:PSL_DATA_USAGE_COLLECTION_AND_SHARING|PSL_DATA_USAGE_ONLY_SHARED`), undefined);
  assert.equal(a.get(`${e}:PSL_DATA_USAGE_EPHEMERAL|`), 'false');
});

test('fails closed on an unknown data type, an unknown purpose or a type the template lacks', () => {
  const template = parseCsv(readFileSync(TEMPLATE, 'utf8'));
  assert.throws(() => buildDataSafety(template, [{ type: 'Gaze', purposes: ['App Functionality'] }]), /no Play mapping/);
  assert.throws(() => buildDataSafety(template, [{ type: 'Email Address', purposes: ['Advertising'] }]), /no Play purpose/);
  assert.throws(() => buildDataSafety(template, [{ type: 'Email Address', purposes: [] }]), /no purpose/);
  assert.throws(() => buildDataSafety(template.filter((r) => r[1] !== 'PSL_EMAIL'), parsePrivacyTable(TABLE)), /template has no/);
});

test('the CSV keeps the template rows and order and only fills the value column', () => {
  const template = parseCsv(readFileSync(TEMPLATE, 'utf8'));
  const out = parseCsv(dataSafetyCsv(TABLE));
  assert.equal(out.length, template.length);
  out.forEach((r, i) => assert.deepEqual([r[0], r[1], r[3], r[4]], [template[i][0], template[i][1], template[i][3], template[i][4]]));
});

test('sendDataSafety posts the CSV as safetyLabels to the dataSafety method', async () => {
  const calls = [];
  const call = async (method, url, init) => {
    calls.push({ method, url, init });
    return {};
  };
  await sendDataSafety(call, 'https://play.test/applications/chat.bipe.app', 'a,b\n');
  assert.deepEqual(calls, [{ method: 'POST', url: 'https://play.test/applications/chat.bipe.app/dataSafety', init: { body: { safetyLabels: 'a,b\n' } } }]);
});
