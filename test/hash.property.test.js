'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const {
  registroAltaInput,
  hashRegistroAlta,
  registroAnulacionInput,
  hashRegistroAnulacion,
} = require('../src/hash');
const {referenceAlta, referenceAnulacion, trimJava} = require('./support/aeatReference');
const {check, fc, logSeed, numRuns} = require('./support/property');
const {
  altaFields,
  anulacionFields,
  altaFieldChange,
  anulacionFieldChange,
  javaTrimPad,
} = require('./support/arbitraries');

/**
 * @typedef {object} VectorCase
 * @property {string} id
 * @property {'ALTA'|'ANULACION'} kind
 * @property {Record<string, string>} fields
 * @property {string} input
 * @property {number} bytes
 * @property {string} hash
 */

/** @type {{cases: VectorCase[]}} */
const vectors = JSON.parse(readFileSync(path.join(__dirname, 'vectors', 'aeat-huella.json'), 'utf8'));

const ALTA_TEXT_KEYS = [
  'idEmisorFactura',
  'numSerieFactura',
  'fechaExpedicionFactura',
  'tipoFactura',
  'cuotaTotal',
  'importeTotal',
  'fechaHoraHusoGenRegistro',
];

const ANULACION_TEXT_KEYS = [
  'idEmisorFacturaAnulada',
  'numSerieFacturaAnulada',
  'fechaExpedicionFacturaAnulada',
  'fechaHoraHusoGenRegistro',
];

/**
 * @param {import('../src/hash').AltaHashFields} fields
 * @param {string} key
 * @returns {string}
 */
function altaText(fields, key) {
  const value = /** @type {Record<string, string|null|undefined>} */ (fields)[key];
  if (typeof value !== 'string') throw new Error(`verifactu: ${key} is not text`);
  return value;
}

/**
 * @param {import('../src/hash').AnulacionHashFields} fields
 * @param {string} key
 * @returns {string}
 */
function anulacionText(fields, key) {
  const value = /** @type {Record<string, string|null|undefined>} */ (fields)[key];
  if (typeof value !== 'string') throw new Error(`verifactu: ${key} is not text`);
  return value;
}

test('fast-check seed', () => {
  logSeed();
  assert.ok(numRuns >= 1);
});

test('the AEAT reference oracle matches the official vectors', () => {
  for (const vector of vectors.cases) {
    const reference = vector.kind === 'ALTA'
      ? referenceAlta(/** @type {import('../src/hash').AltaHashFields} */ (vector.fields))
      : referenceAnulacion(/** @type {import('../src/hash').AnulacionHashFields} */ (vector.fields));
    const hash = vector.kind === 'ALTA'
      ? hashRegistroAlta(/** @type {import('../src/hash').AltaHashFields} */ (vector.fields))
      : hashRegistroAnulacion(/** @type {import('../src/hash').AnulacionHashFields} */ (vector.fields));
    assert.equal(reference.input, vector.input, vector.id);
    assert.equal(Buffer.byteLength(reference.input, 'utf8'), vector.bytes, vector.id);
    assert.equal(reference.hash, vector.hash, vector.id);
    assert.equal(hash, vector.hash, vector.id);
  }
});

test('an alta hash matches the AEAT algorithm and does not depend on key order', () => {
  check(fc.property(altaFields, fields => {
    const reference = referenceAlta(fields);
    assert.equal(registroAltaInput(fields), reference.input);
    assert.equal(hashRegistroAlta(fields), reference.hash);
    assert.equal(hashRegistroAlta({...fields}), reference.hash);
    /** @type {Record<string, string|null|undefined>} */
    const reversed = {};
    for (const key of Object.keys(fields).reverse()) reversed[key] = /** @type {string|null|undefined} */ (fields[/** @type {keyof typeof fields} */ (key)]);
    assert.equal(hashRegistroAlta(/** @type {import('../src/hash').AltaHashFields} */ (reversed)), reference.hash);
    assert.match(reference.hash, /^[0-9A-F]{64}$/);
    return true;
  }));
});

test('an anulacion hash matches the AEAT algorithm and does not depend on key order', () => {
  check(fc.property(anulacionFields, fields => {
    const reference = referenceAnulacion(fields);
    assert.equal(registroAnulacionInput(fields), reference.input);
    assert.equal(hashRegistroAnulacion(fields), reference.hash);
    assert.equal(hashRegistroAnulacion({...fields}), reference.hash);
    /** @type {Record<string, string|null|undefined>} */
    const reversed = {};
    for (const key of Object.keys(fields).reverse()) reversed[key] = /** @type {string|null|undefined} */ (fields[/** @type {keyof typeof fields} */ (key)]);
    assert.equal(hashRegistroAnulacion(/** @type {import('../src/hash').AnulacionHashFields} */ (reversed)), reference.hash);
    assert.match(reference.hash, /^[0-9A-F]{64}$/);
    return true;
  }));
});

test('changing any hashed alta field changes the hash', () => {
  check(fc.property(altaFieldChange, ({fields, next}) => {
    const before = referenceAlta(fields);
    const after = referenceAlta(next);
    assert.notEqual(before.input, after.input);
    assert.notEqual(before.hash, after.hash);
    assert.equal(hashRegistroAlta(fields), before.hash);
    assert.equal(hashRegistroAlta(next), after.hash);
    assert.equal(registroAltaInput(next), after.input);
    return true;
  }));
});

test('changing any hashed anulacion field changes the hash', () => {
  check(fc.property(anulacionFieldChange, ({fields, next}) => {
    const before = referenceAnulacion(fields);
    const after = referenceAnulacion(next);
    assert.notEqual(before.input, after.input);
    assert.notEqual(before.hash, after.hash);
    assert.equal(hashRegistroAnulacion(fields), before.hash);
    assert.equal(hashRegistroAnulacion(next), after.hash);
    assert.equal(registroAnulacionInput(next), after.input);
    return true;
  }));
});

test('Java trim edges do not change an alta hash, and a NBSP does', () => {
  check(fc.property(altaFields, fc.constantFrom(...ALTA_TEXT_KEYS), javaTrimPad, (fields, key, pad) => {
    const value = altaText(fields, key);
    const padded = /** @type {import('../src/hash').AltaHashFields} */ ({...fields, [key]: `${pad}${value}${pad}`});
    assert.equal(trimJava(altaText(padded, key)), trimJava(value));
    assert.equal(hashRegistroAlta(padded), hashRegistroAlta(fields));
    assert.equal(registroAltaInput(padded), referenceAlta(fields).input);
    const marked = /** @type {import('../src/hash').AltaHashFields} */ ({...fields, [key]: `\u00A0${value}`});
    assert.notEqual(hashRegistroAlta(marked), hashRegistroAlta(fields));
    assert.equal(hashRegistroAlta(marked), referenceAlta(marked).hash);
    return true;
  }));
});

test('Java trim edges do not change an anulacion hash, and a NBSP does', () => {
  check(fc.property(anulacionFields, fc.constantFrom(...ANULACION_TEXT_KEYS), javaTrimPad, (fields, key, pad) => {
    const value = anulacionText(fields, key);
    const padded = /** @type {import('../src/hash').AnulacionHashFields} */ ({...fields, [key]: `${pad}${value}${pad}`});
    assert.equal(hashRegistroAnulacion(padded), hashRegistroAnulacion(fields));
    assert.equal(registroAnulacionInput(padded), referenceAnulacion(fields).input);
    const marked = /** @type {import('../src/hash').AnulacionHashFields} */ ({...fields, [key]: `\u00A0${value}`});
    assert.notEqual(hashRegistroAnulacion(marked), hashRegistroAnulacion(fields));
    assert.equal(hashRegistroAnulacion(marked), referenceAnulacion(marked).hash);
    return true;
  }));
});

test('a missing, blank, or whitespace previous hash is the same first record', () => {
  check(fc.property(altaFields, javaTrimPad, (fields, pad) => {
    const first = {...fields, huella: /** @type {null} */ (null)};
    const hash = hashRegistroAlta(first);
    const {huella: _huella, ...omitted} = first;
    assert.equal(hashRegistroAlta(omitted), hash);
    assert.equal(hashRegistroAlta({...first, huella: ''}), hash);
    assert.equal(hashRegistroAlta({...first, huella: pad}), hash);
    assert.equal(registroAltaInput(first), referenceAlta(first).input);
    assert.match(referenceAlta(first).input, /(?:^|&)Huella=&/);
    const chained = {...first, huella: 'B'.repeat(64)};
    assert.notEqual(hashRegistroAlta(chained), hash);
    assert.ok(registroAltaInput(chained).includes(`Huella=${'B'.repeat(64)}`));
    return true;
  }));
});
