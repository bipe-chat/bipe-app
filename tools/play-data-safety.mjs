// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: APP-STORE-PERMISSION.md (AGPL section 7)
// Copyright 2026 Bipe contributors

// The Play Data safety form as an API call (bipe-chat/bipe#1704). The Play Developer API takes the whole form as
// one CSV (applications.dataSafety, field safetyLabels). The CSV is the template that the Play Console exports
// (tools/data/play-data-safety-template.csv) with the "Response value" column filled. The answers come from the
// ## App Privacy table of bipe-shared product/appstore.md, the same table that feeds App Store Connect, so the
// two stores cannot drift. Node built-ins only.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const TEMPLATE = fileURLToPath(new URL('./data/play-data-safety-template.csv', import.meta.url));

// Apple data type (first column of the App Privacy table) to the Play data types and whether the person can
// turn the collection off. The table has no required or optional column, so it lives here.
export const TYPES = {
  'Email Address': { play: ['PSL_EMAIL'], control: 'OPTIONAL' },
  'Precise Location': { play: ['PSL_PRECISE_LOCATION'], control: 'OPTIONAL' },
  'Phone Number': { play: ['PSL_PHONE'], control: 'OPTIONAL' },
  Contacts: { play: ['PSL_CONTACTS'], control: 'OPTIONAL' },
  'Photos or Videos': { play: ['PSL_PHOTOS', 'PSL_VIDEOS'], control: 'OPTIONAL' },
  'Audio Data': { play: ['PSL_AUDIO'], control: 'OPTIONAL' },
  'User ID': { play: ['PSL_USER_ACCOUNT'], control: 'REQUIRED' },
  'Device ID': { play: ['PSL_DEVICE_ID'], control: 'REQUIRED' },
  'Product Interaction': { play: ['PSL_USER_INTERACTION'], control: 'REQUIRED' },
  'Other Diagnostic Data': { play: ['PSL_PERFORMANCE_DIAGNOSTICS'], control: 'OPTIONAL' },
};

// Apple purpose to Play purpose. Any other purpose stops the run.
export const PURPOSES = {
  'App Functionality': 'PSL_APP_FUNCTIONALITY',
  Analytics: 'PSL_ANALYTICS',
};

// Answers that do not come from the table. Bipe collects no data for sharing with a third party, so no data
// type is marked shared, and no type is processed ephemerally.
export const FIXED = {
  accountCreation: 'Invite code, a name and a PIN. No phone number is asked.',
  deletionUrl: 'https://bipe.chat/privacidade/',
};

/** RFC 4180 parser: quoted fields, doubled quotes, commas and newlines inside quotes. */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

export function serializeCsv(rows) {
  const cell = (v) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return rows.map((r) => r.map(cell).join(',')).join('\n') + '\n';
}

/** The rows of the ## App Privacy table: { type, purposes: [Apple purpose] }. */
export function parsePrivacyTable(text) {
  const out = [];
  for (const line of text.split('\n')) {
    const cells = line.split('|').map((c) => c.trim());
    if (cells.length < 6 || cells[0] !== '' || /^-+$/.test(cells[1]) || cells[1] === 'Data type') continue;
    out.push({ type: cells[1], purposes: cells[4].split(',').map((p) => p.trim()).filter(Boolean) });
  }
  if (!out.length) throw new Error('the App Privacy section has no table rows');
  return out;
}

/**
 * Fills the template. Fails closed: a data type or purpose that has no mapping, or an id the template does not
 * hold, throws, so a new row in the App Privacy table can never go out half answered.
 */
export function buildDataSafety(templateRows, table, { fixed = FIXED } = {}) {
  const [header, ...body] = templateRows;
  const answers = new Map();
  const put = (q, r, v) => answers.set(`${q}\u0000${r}`, v);
  put('PSL_DATA_COLLECTION_COLLECTS_PERSONAL_DATA', '', 'true');
  put('PSL_DATA_COLLECTION_ENCRYPTED_IN_TRANSIT', '', 'true');
  put('PSL_SUPPORTED_ACCOUNT_CREATION_METHODS', 'PSL_ACM_OTHER', 'true');
  put('PSL_ACM_SPECIFY', '', fixed.accountCreation);
  put('PSL_ACCOUNT_DELETION_URL', '', fixed.deletionUrl);
  put('PSL_SUPPORT_DATA_DELETION_BY_USER', 'DATA_DELETION_YES', 'true');
  put('PSL_DATA_DELETION_URL', '', fixed.deletionUrl);
  for (const { type, purposes } of table) {
    const map = TYPES[type];
    if (!map) throw new Error(`no Play mapping for the App Privacy data type "${type}" (tools/play-data-safety.mjs)`);
    const play = purposes.map((p) => {
      if (!PURPOSES[p]) throw new Error(`no Play purpose for "${p}" in the row "${type}"`);
      return PURPOSES[p];
    });
    if (!play.length) throw new Error(`the row "${type}" has no purpose`);
    for (const id of map.play) {
      const q = `PSL_DATA_USAGE_RESPONSES:${id}`;
      put(`${q}:PSL_DATA_USAGE_COLLECTION_AND_SHARING`, 'PSL_DATA_USAGE_ONLY_COLLECTED', 'true');
      put(`${q}:PSL_DATA_USAGE_EPHEMERAL`, '', 'false');
      put(`${q}:DATA_USAGE_USER_CONTROL`, `PSL_DATA_USAGE_USER_CONTROL_${map.control}`, 'true');
      for (const p of play) put(`${q}:DATA_USAGE_COLLECTION_PURPOSE`, p, 'true');
      // The data type itself is ticked in step 3 of the form.
      const group = body.find((r) => r[0].startsWith('PSL_DATA_TYPES_') && r[1] === id);
      if (!group) throw new Error(`the template has no data type ${id}`);
      put(group[0], id, 'true');
    }
  }
  const used = new Set();
  const rows = body.map((r) => {
    const key = `${r[0]}\u0000${r[1]}`;
    if (!answers.has(key)) return r;
    used.add(key);
    const next = [...r];
    next[2] = answers.get(key);
    return next;
  });
  const missing = [...answers.keys()].filter((k) => !used.has(k)).map((k) => k.replace('\u0000', ' / '));
  if (missing.length) throw new Error(`the template has no row for: ${missing.join(', ')}`);
  return [header, ...rows];
}

/** The CSV text for applications.dataSafety. */
export function dataSafetyCsv(privacyText, template = readFileSync(TEMPLATE, 'utf8')) {
  return serializeCsv(buildDataSafety(parseCsv(template), parsePrivacyTable(privacyText)));
}

/** POST applications/{package}/dataSafety. A successful call returns an empty body. */
export async function sendDataSafety(call, appUrl, csv) {
  await call('POST', `${appUrl}/dataSafety`, { body: { safetyLabels: csv } });
}
