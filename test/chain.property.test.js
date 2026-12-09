'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {register} = require('../index');
const {fakeContext, InvoiceIssued, InvoiceCancelled} = require('./fakes');
const {
  hashRegistroAlta,
  hashRegistroAnulacion,
  registroAltaInput,
  registroAnulacionInput,
} = require('../src/hash');
const {buildRegistroAlta, buildRegistroAnulacion} = require('../src/xml');
const {fakeClock} = require('./support/clock');
const {referenceAlta, referenceAnulacion} = require('./support/aeatReference');
const {check, fc, logSeed, numRuns} = require('./support/property');
const {registrationSequence} = require('./support/arbitraries');
const {
  parseRegistroAlta,
  parseRegistroAnulacion,
  altaHashFields,
  anulacionHashFields,
} = require('./support/xmlTree');

test('fast-check seed', () => {
  logSeed();
  assert.ok(numRuns >= 1);
});

test('the fake clock steps calendar days without reading the system clock', () => {
  const leap = fakeClock({
    year: 2024, month: 2, day: 28, hour: 23, minute: 59, second: 59, offsetMinutes: 60,
  });
  assert.equal(leap.timestamp(), '2024-02-28T23:59:59+01:00');
  const next = leap.plusSeconds(1);
  assert.equal(next.issueDate(), '2024-02-29');
  assert.equal(next.timestamp(), '2024-02-29T00:00:00+01:00');
  assert.equal(next.plusSeconds(86400).issueDate(), '2024-03-01');
  const common = fakeClock({
    year: 2025, month: 2, day: 28, hour: 0, minute: 0, second: 0, offsetMinutes: -90,
  });
  assert.equal(common.timestamp(), '2025-02-28T00:00:00-01:30');
  assert.equal(common.plusSeconds(86400).issueDate(), '2025-03-01');
});

/**
 * @returns {{database: import('node:sqlite').DatabaseSync, issued: (event: InstanceType<typeof InvoiceIssued>) => void, cancelled: (event: InstanceType<typeof InvoiceCancelled>) => void}}
 */
function open() {
  const context = fakeContext();
  register(context);
  const bus = /** @type {any} */ (context.eventBus);
  const issued = bus.sync.find((/** @type {any} */ subscriber) => subscriber.EventType.type === 'InvoiceIssued');
  const cancelled = bus.sync.find((/** @type {any} */ subscriber) => subscriber.EventType.type === 'InvoiceCancelled');
  if (!issued || !cancelled) throw new Error('verifactu: invoice subscribers were not registered');
  return {
    database: context.connection.database,
    issued: event => issued.handler(event),
    cancelled: event => cancelled.handler(event),
  };
}

/**
 * @param {'ALTA'|'ANULACION'} kind
 * @param {import('../src/hash').AltaHashFields|import('../src/hash').AnulacionHashFields} fields
 * @returns {string}
 */
function hashOf(kind, fields) {
  return kind === 'ALTA'
    ? hashRegistroAlta(/** @type {import('../src/hash').AltaHashFields} */ (fields))
    : hashRegistroAnulacion(/** @type {import('../src/hash').AnulacionHashFields} */ (fields));
}

/**
 * @param {'ALTA'|'ANULACION'} kind
 * @param {import('../src/hash').AltaHashFields|import('../src/hash').AnulacionHashFields} fields
 * @returns {{input: string, hash: string}}
 */
function referenceOf(kind, fields) {
  return kind === 'ALTA'
    ? referenceAlta(/** @type {import('../src/hash').AltaHashFields} */ (fields))
    : referenceAnulacion(/** @type {import('../src/hash').AnulacionHashFields} */ (fields));
}

/**
 * @param {'ALTA'|'ANULACION'} kind
 * @param {import('../src/hash').AltaHashFields|import('../src/hash').AnulacionHashFields} fields
 * @returns {import('../src/hash').AltaHashFields|import('../src/hash').AnulacionHashFields}
 */
function tamperSerie(kind, fields) {
  if (kind === 'ALTA') {
    const alta = /** @type {import('../src/hash').AltaHashFields} */ (fields);
    const serie = alta.numSerieFactura;
    return {...alta, numSerieFactura: serie.endsWith('X') ? `${serie.slice(0, -1)}Y` : `${serie}X`};
  }
  const anulacion = /** @type {import('../src/hash').AnulacionHashFields} */ (fields);
  const serie = anulacion.numSerieFacturaAnulada;
  return {
    ...anulacion,
    numSerieFacturaAnulada: serie.endsWith('X') ? `${serie.slice(0, -1)}Y` : `${serie}X`,
  };
}

test('registrations and cancellations form one chain with no gaps or forks', () => {
  check(fc.property(registrationSequence, commands => {
    assert.ok(commands.length >= 1);
    const {database, issued, cancelled} = open();
    database.exec('BEGIN');
    try {
      for (const command of commands) {
        if (command.kind === 'ALTA') {
          issued(new InvoiceIssued(/** @type {import('./support/arbitraries').IssuedEvent} */ (command.event)));
        } else {
          cancelled(new InvoiceCancelled(/** @type {import('./support/arbitraries').CancelledEvent} */ (command.event)));
        }
      }
      const rows = /** @type {{seq: number, kind: 'ALTA'|'ANULACION', invoice_id: string, invoice_number: string, issuer_nif: string, expedition_date: string, previous_hash: string|null, hash: string, xml: string, created_at: string}[]} */ (
        database.prepare('SELECT seq, kind, invoice_id, invoice_number, issuer_nif, expedition_date, previous_hash, hash, xml, created_at FROM verifactu_registration ORDER BY seq').all()
      );
      assert.equal(rows.length, commands.length);
      assert.deepEqual(rows.map(row => row.seq), rows.map((_, index) => index + 1));
      assert.deepEqual(
        rows.map(row => row.previous_hash),
        [null, ...rows.slice(0, -1).map(row => row.hash)],
      );
      assert.equal(new Set(rows.map(row => row.hash)).size, rows.length);

      /** @type {(import('../src/hash').AltaHashFields|import('../src/hash').AnulacionHashFields)[]} */
      const parsedFields = [];
      for (let index = 0; index < rows.length; index += 1) {
        const row = rows[index];
        const command = commands[index];
        assert.equal(row.kind, command.kind);
        assert.equal(row.invoice_id, command.event.invoiceId);
        const stamp = command.kind === 'ALTA'
          ? /** @type {import('./support/arbitraries').IssuedEvent} */ (command.event).issuedAt
          : /** @type {import('./support/arbitraries').CancelledEvent} */ (command.event).cancelledAt;
        assert.equal(row.created_at, stamp);

        if (row.kind === 'ALTA') {
          const parsed = parseRegistroAlta(row.xml);
          assert.equal(buildRegistroAlta(parsed), row.xml);
          const fields = altaHashFields(parsed);
          parsedFields.push(fields);
          assert.equal(row.issuer_nif, fields.idEmisorFactura);
          assert.equal(row.invoice_number, fields.numSerieFactura);
          assert.equal(row.expedition_date, fields.fechaExpedicionFactura);
          assert.equal(row.previous_hash, fields.huella ?? null);
          assert.equal(row.created_at, fields.fechaHoraHusoGenRegistro);
        } else {
          const parsed = parseRegistroAnulacion(row.xml);
          assert.equal(buildRegistroAnulacion(parsed), row.xml);
          const fields = anulacionHashFields(parsed);
          parsedFields.push(fields);
          assert.equal(row.issuer_nif, fields.idEmisorFacturaAnulada);
          assert.equal(row.invoice_number, fields.numSerieFacturaAnulada);
          assert.equal(row.expedition_date, fields.fechaExpedicionFacturaAnulada);
          assert.equal(row.previous_hash, fields.huella ?? null);
          assert.equal(row.created_at, fields.fechaHoraHusoGenRegistro);
        }

        const fields = parsedFields[index];
        const reference = referenceOf(row.kind, fields);
        const input = row.kind === 'ALTA'
          ? registroAltaInput(/** @type {import('../src/hash').AltaHashFields} */ (fields))
          : registroAnulacionInput(/** @type {import('../src/hash').AnulacionHashFields} */ (fields));
        assert.equal(input, reference.input);
        assert.equal(hashOf(row.kind, fields), reference.hash);
        assert.equal(row.hash, reference.hash);
        if (index === 0) {
          assert.equal(row.previous_hash, null);
          assert.match(row.xml, /<sf:PrimerRegistro>S<\/sf:PrimerRegistro>/);
          assert.doesNotMatch(row.xml, /RegistroAnterior/);
          assert.match(input, /Huella=&/);
        } else {
          const previous = rows[index - 1];
          assert.equal(row.previous_hash, previous.hash);
          assert.match(input, new RegExp(`Huella=${previous.hash}&`));
          assert.match(row.xml, new RegExp(`<sf:RegistroAnterior>[\\s\\S]*<sf:Huella>${previous.hash}</sf:Huella>`));
          assert.match(row.xml, new RegExp(`<sf:IDEmisorFactura>${previous.issuer_nif}</sf:IDEmisorFactura>`));
          assert.match(row.xml, new RegExp(`<sf:NumSerieFactura>${previous.invoice_number}</sf:NumSerieFactura>`));
          assert.match(row.xml, new RegExp(`<sf:FechaExpedicionFactura>${previous.expedition_date}</sf:FechaExpedicionFactura>`));
        }
      }

      for (let index = 0; index < rows.length; index += 1) {
        const changed = tamperSerie(rows[index].kind, parsedFields[index]);
        const changedHash = hashOf(rows[index].kind, changed);
        assert.notEqual(referenceOf(rows[index].kind, changed).input, referenceOf(rows[index].kind, parsedFields[index]).input);
        assert.notEqual(changedHash, rows[index].hash);
        assert.equal(changedHash, referenceOf(rows[index].kind, changed).hash);
        let previousHash = changedHash;
        for (let later = index + 1; later < rows.length; later += 1) {
          const linked = {...parsedFields[later], huella: previousHash};
          const linkedHash = hashOf(rows[later].kind, linked);
          assert.notEqual(linkedHash, rows[later].hash);
          assert.equal(linkedHash, referenceOf(rows[later].kind, linked).hash);
          previousHash = linkedHash;
        }
      }
    } finally {
      database.exec('ROLLBACK');
    }
    return true;
  }));
});
