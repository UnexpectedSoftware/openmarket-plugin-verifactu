'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {formatAmount, formatExpeditionDate, buildRegistroAlta, buildRegistroAnulacion} = require('../src/xml');
const {registroAltaInput, registroAnulacionInput} = require('../src/hash');
const {fakeClock} = require('./support/clock');
const {referenceAlta, referenceAnulacion} = require('./support/aeatReference');
const {check, fc, logSeed, numRuns} = require('./support/property');
const {altaDocument, anulacionDocument, instant} = require('./support/arbitraries');
const {
  parseAmount,
  parseRegistroAlta,
  parseRegistroAnulacion,
  altaHashFields,
  anulacionHashFields,
} = require('./support/xmlTree');

test('fast-check seed', () => {
  logSeed();
  assert.ok(numRuns >= 1);
});

test('an amount in cents round-trips through the two-decimal form', () => {
  check(fc.property(fc.integer({min: -1_000_000, max: 1_000_000}), value => {
    const text = formatAmount(value);
    assert.equal(parseAmount(text), value);
    assert.equal(formatAmount(parseAmount(text)), text);
    return true;
  }));
});

test('an expedition date round-trips through DD-MM-YYYY', () => {
  check(fc.property(instant, parts => {
    const iso = fakeClock(parts).issueDate();
    const expedition = formatExpeditionDate(iso);
    const [day, month, year] = expedition.split('-');
    assert.equal(`${year}-${month}-${day}`, iso);
    assert.equal(formatExpeditionDate(`${year}-${month}-${day}`), expedition);
    return true;
  }));
});

test('a RegistroAlta round-trips through XML and keeps the AEAT hash', () => {
  check(fc.property(altaDocument, document => {
    const xml = buildRegistroAlta(document);
    const parsed = parseRegistroAlta(xml);
    assert.deepEqual(parsed, document);
    assert.equal(buildRegistroAlta(parsed), xml);
    const fields = altaHashFields(parsed);
    const reference = referenceAlta(fields);
    assert.equal(registroAltaInput(fields), reference.input);
    assert.equal(parsed.hash, reference.hash);
    if (document.previous == null) assert.match(reference.input, /(?:^|&)Huella=&/);
    else assert.ok(reference.input.includes(`Huella=${document.previous.huella}&`));
    return true;
  }));
});

test('a RegistroAnulacion round-trips through XML and keeps the AEAT hash', () => {
  check(fc.property(anulacionDocument, document => {
    const xml = buildRegistroAnulacion(document);
    const parsed = parseRegistroAnulacion(xml);
    assert.deepEqual(parsed, document);
    assert.equal(buildRegistroAnulacion(parsed), xml);
    const fields = anulacionHashFields(parsed);
    const reference = referenceAnulacion(fields);
    assert.equal(registroAnulacionInput(fields), reference.input);
    assert.equal(parsed.hash, reference.hash);
    if (document.previous == null) assert.match(reference.input, /(?:^|&)Huella=&/);
    else assert.ok(reference.input.includes(`Huella=${document.previous.huella}&`));
    return true;
  }));
});
