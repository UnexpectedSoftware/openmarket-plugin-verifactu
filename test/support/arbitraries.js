'use strict';

const {fc} = require('./property');
const {daysInMonth, fakeClock, parseTimestamp} = require('./clock');
const {trimJava} = require('./aeatReference');
const {formatAmount, formatExpeditionDate, requireTimestamp} = require('../../src/xml');
const {hashRegistroAlta, hashRegistroAnulacion} = require('../../src/hash');

/**
 * Generators emit values only by calling the plugin's own formatters and, for a
 * registration, the sync subscriber. They do not read the system clock.
 */

const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const SERIE = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789/-';
const WORDS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const TEXT = `${WORDS} &<>"'/-`;
const TIPOS = ['F1', 'F2', 'F3', 'R1', 'R2', 'R3', 'R4', 'R5'];
const OFFSETS = [-720, -60, 0, 60, 90, 120, 180, 330, 345, 540, 600, 840];

/** @type {('idEmisorFactura'|'numSerieFactura'|'fechaExpedicionFactura'|'tipoFactura'|'cuotaTotal'|'importeTotal'|'huella'|'fechaHoraHusoGenRegistro')[]} */
const ALTA_KEYS = [
  'idEmisorFactura',
  'numSerieFactura',
  'fechaExpedicionFactura',
  'tipoFactura',
  'cuotaTotal',
  'importeTotal',
  'huella',
  'fechaHoraHusoGenRegistro',
];

/** @type {('idEmisorFacturaAnulada'|'numSerieFacturaAnulada'|'fechaExpedicionFacturaAnulada'|'huella'|'fechaHoraHusoGenRegistro')[]} */
const ANULACION_KEYS = [
  'idEmisorFacturaAnulada',
  'numSerieFacturaAnulada',
  'fechaExpedicionFacturaAnulada',
  'huella',
  'fechaHoraHusoGenRegistro',
];

/**
 * @param {string} alphabet
 * @param {number} min
 * @param {number} max
 * @returns {import('fast-check').Arbitrary<string>}
 */
function text(alphabet, min, max) {
  return fc.string({
    minLength: min,
    maxLength: max,
    unit: fc.constantFrom(...alphabet.split('')),
  }).filter(value => value.trim() !== '' && trimJava(value) !== '');
}

const nif = fc.tuple(
  fc.constantFrom(...LETTERS.split('')),
  fc.integer({min: 0, max: 9999999}),
  fc.constantFrom(...LETTERS.split('')),
).map(([head, digits, tail]) => `${head}${String(digits).padStart(7, '0')}${tail}`);

const serie = text(SERIE, 1, 60);
const words = text(WORDS, 1, 40);
const phrase = text(TEXT, 1, 80);
const tipoFactura = fc.constantFrom(...TIPOS);
const cents = fc.integer({min: -1_000_000, max: 1_000_000});
const huella = fc.string({
  minLength: 64,
  maxLength: 64,
  unit: fc.constantFrom(...'0123456789ABCDEF'.split('')),
});
const flag = fc.constantFrom(/** @type {const} */ ('S'), /** @type {const} */ ('N'));

const instant = fc.integer({min: 2024, max: 2030}).chain(year =>
  fc.integer({min: 1, max: 12}).chain(month =>
    fc.integer({min: 1, max: daysInMonth(year, month)}).chain(day =>
      fc.record({
        year: fc.constant(year),
        month: fc.constant(month),
        day: fc.constant(day),
        hour: fc.integer({min: 0, max: 23}),
        minute: fc.integer({min: 0, max: 59}),
        second: fc.integer({min: 0, max: 59}),
        offsetMinutes: fc.constantFrom(...OFFSETS),
      }))));

const javaTrimPad = fc.string({
  minLength: 1,
  maxLength: 4,
  unit: fc.integer({min: 0, max: 0x20}).map(code => String.fromCharCode(code)),
});

/**
 * @param {string} value
 * @param {number} salt 1–9
 * @returns {string}
 */
function bumpNif(value, salt) {
  const chars = value.split('');
  const index = (salt - 1) % chars.length;
  chars[index] = chars[index] === 'A' ? 'B' : 'A';
  return chars.join('');
}

/**
 * @param {string} value
 * @param {number} salt
 * @param {number} max
 * @returns {string}
 */
function bumpText(value, salt, max) {
  const mark = `Z${salt}`;
  if (value.startsWith(mark)) return bumpText(`${value.slice(mark.length)}Q`, salt, max);
  if (value.length + mark.length <= max) return `${mark}${value}`;
  return `${mark}${value.slice(0, Math.max(0, max - mark.length))}`;
}

/**
 * @param {string} value
 * @param {number} salt
 * @returns {string}
 */
function bumpExpeditionDate(value, salt) {
  const match = /^(\d{2})-(\d{2})-(\d{4})$/.exec(value);
  if (!match) throw new Error(`verifactu: expedition date ${value}`);
  const clock = fakeClock({
    year: Number(match[3]),
    month: Number(match[2]),
    day: Number(match[1]),
    hour: 12,
    minute: 0,
    second: 0,
    offsetMinutes: 0,
  });
  return formatExpeditionDate(clock.plusSeconds(salt * 86400).issueDate());
}

/**
 * @param {string} value
 * @param {number} salt
 * @returns {string}
 */
function bumpTimestamp(value, salt) {
  return requireTimestamp(fakeClock(parseTimestamp(value)).plusSeconds(salt).timestamp(), 'fechaHoraHusoGenRegistro');
}

/**
 * @param {string} value
 * @param {number} salt
 * @returns {string}
 */
function bumpAmount(value, salt) {
  const match = /^(-?)(\d+)\.(\d{2})$/.exec(value);
  if (!match) throw new Error(`verifactu: amount ${value}`);
  const sign = match[1] === '-' ? -1 : 1;
  const amount = sign * (Number(match[2]) * 100 + Number(match[3]));
  return formatAmount(amount + salt);
}

/**
 * @param {string} value
 * @returns {string}
 */
function bumpTipo(value) {
  const index = TIPOS.indexOf(value);
  return TIPOS[(index + 1) % TIPOS.length];
}

/**
 * @param {string|null|undefined} value
 * @returns {string}
 */
function bumpHuella(value) {
  const text = value == null ? '' : trimJava(value);
  if (!/^[0-9A-F]{64}$/.test(text)) return 'A'.repeat(64);
  const chars = text.split('');
  chars[63] = chars[63] === '0' ? '1' : '0';
  return chars.join('');
}

/**
 * Lexical alta fields. Dates, amounts and the timestamp pass through the plugin formatters.
 * @param {{nif: string, numSerie: string, instant: import('./clock').Instant, tipoFactura: string, quotaCents: number, totalCents: number, huella: string|null}} spec
 * @returns {import('../../src/hash').AltaHashFields}
 */
function altaFieldsFrom(spec) {
  const clock = fakeClock(spec.instant);
  return {
    idEmisorFactura: spec.nif,
    numSerieFactura: spec.numSerie,
    fechaExpedicionFactura: formatExpeditionDate(clock.issueDate()),
    tipoFactura: spec.tipoFactura,
    cuotaTotal: formatAmount(spec.quotaCents),
    importeTotal: formatAmount(spec.totalCents),
    huella: spec.huella,
    fechaHoraHusoGenRegistro: requireTimestamp(clock.timestamp(), 'fechaHoraHusoGenRegistro'),
  };
}

/**
 * @param {{nif: string, numSerie: string, instant: import('./clock').Instant, huella: string|null}} spec
 * @returns {import('../../src/hash').AnulacionHashFields}
 */
function anulacionFieldsFrom(spec) {
  const clock = fakeClock(spec.instant);
  return {
    idEmisorFacturaAnulada: spec.nif,
    numSerieFacturaAnulada: spec.numSerie,
    fechaExpedicionFacturaAnulada: formatExpeditionDate(clock.issueDate()),
    huella: spec.huella,
    fechaHoraHusoGenRegistro: requireTimestamp(clock.timestamp(), 'fechaHoraHusoGenRegistro'),
  };
}

/**
 * @param {import('../../src/hash').AltaHashFields} fields
 * @param {typeof ALTA_KEYS[number]} key
 * @param {number} salt
 * @returns {import('../../src/hash').AltaHashFields}
 */
function withAltaField(fields, key, salt) {
  /** @type {import('../../src/hash').AltaHashFields} */
  const next = {...fields};
  if (key === 'idEmisorFactura') next.idEmisorFactura = bumpNif(fields.idEmisorFactura, salt);
  else if (key === 'numSerieFactura') next.numSerieFactura = bumpText(fields.numSerieFactura, salt, 60);
  else if (key === 'fechaExpedicionFactura') next.fechaExpedicionFactura = bumpExpeditionDate(fields.fechaExpedicionFactura, salt);
  else if (key === 'tipoFactura') next.tipoFactura = bumpTipo(fields.tipoFactura);
  else if (key === 'cuotaTotal') next.cuotaTotal = bumpAmount(fields.cuotaTotal, salt);
  else if (key === 'importeTotal') next.importeTotal = bumpAmount(fields.importeTotal, salt);
  else if (key === 'huella') next.huella = bumpHuella(fields.huella);
  else next.fechaHoraHusoGenRegistro = bumpTimestamp(fields.fechaHoraHusoGenRegistro, salt);
  return next;
}

/**
 * @param {import('../../src/hash').AnulacionHashFields} fields
 * @param {typeof ANULACION_KEYS[number]} key
 * @param {number} salt
 * @returns {import('../../src/hash').AnulacionHashFields}
 */
function withAnulacionField(fields, key, salt) {
  /** @type {import('../../src/hash').AnulacionHashFields} */
  const next = {...fields};
  if (key === 'idEmisorFacturaAnulada') next.idEmisorFacturaAnulada = bumpNif(fields.idEmisorFacturaAnulada, salt);
  else if (key === 'numSerieFacturaAnulada') next.numSerieFacturaAnulada = bumpText(fields.numSerieFacturaAnulada, salt, 60);
  else if (key === 'fechaExpedicionFacturaAnulada') next.fechaExpedicionFacturaAnulada = bumpExpeditionDate(fields.fechaExpedicionFacturaAnulada, salt);
  else if (key === 'huella') next.huella = bumpHuella(fields.huella);
  else next.fechaHoraHusoGenRegistro = bumpTimestamp(fields.fechaHoraHusoGenRegistro, salt);
  return next;
}

const fieldSpec = {
  nif,
  numSerie: serie,
  instant,
  huella: fc.option(huella, {nil: null}),
};

const altaFields = fc.record({
  ...fieldSpec,
  tipoFactura,
  quotaCents: cents,
  totalCents: cents,
}).map(altaFieldsFrom);

const anulacionFields = fc.record(fieldSpec).map(anulacionFieldsFrom);

const altaFieldChange = fc.record({
  fields: altaFields,
  key: fc.constantFrom(...ALTA_KEYS),
  salt: fc.integer({min: 1, max: 9}),
}).map(({fields, key, salt}) => ({fields, key, next: withAltaField(fields, key, salt)}));

const anulacionFieldChange = fc.record({
  fields: anulacionFields,
  key: fc.constantFrom(...ANULACION_KEYS),
  salt: fc.integer({min: 1, max: 9}),
}).map(({fields, key, salt}) => ({fields, key, next: withAnulacionField(fields, key, salt)}));

/**
 * @param {{kind: 'S1'|'E'|'N', percent: number, causeE: string, causeN: string, baseCents: number, quotaCents: number}} raw
 * @returns {import('../../src/xml').VatBreakdownRow}
 */
function vatRowFrom(raw) {
  if (raw.kind === 'E') {
    return {kind: 'E', percent: 0, cause: raw.causeE, baseCents: raw.baseCents, quotaCents: 0};
  }
  if (raw.kind === 'N') {
    return {kind: 'N', percent: 0, cause: raw.causeN, baseCents: raw.baseCents, quotaCents: 0};
  }
  return {kind: 'S1', percent: raw.percent, cause: null, baseCents: raw.baseCents, quotaCents: raw.quotaCents};
}

const vatRow = fc.record({
  kind: fc.constantFrom(/** @type {const} */ ('S1'), /** @type {const} */ ('E'), /** @type {const} */ ('N')),
  percent: fc.integer({min: 0, max: 999}),
  causeE: fc.constantFrom('E1', 'E2', 'E3', 'E4', 'E5', 'E6'),
  causeN: fc.constantFrom('N1', 'N2'),
  baseCents: cents,
  quotaCents: cents,
}).map(vatRowFrom);

/**
 * @param {import('../../src/xml').VatBreakdownRow[]} rows
 * @returns {{cuotaTotal: string, importeTotal: string}}
 */
function totalsFrom(rows) {
  const quota = rows.reduce((sum, row) => sum + row.quotaCents, 0);
  const gross = rows.reduce((sum, row) => sum + row.baseCents + row.quotaCents, 0);
  return {cuotaTotal: formatAmount(quota), importeTotal: formatAmount(gross)};
}

/**
 * @typedef {object} SoftwareSpec
 * @property {string} legalName
 * @property {string} nif
 * @property {string} systemName
 * @property {string} systemId
 * @property {string} version
 * @property {string} installation
 * @property {'S'|'N'} solo
 * @property {'S'|'N'} multi
 * @property {'S'|'N'} indicador
 */

/**
 * @param {SoftwareSpec} spec
 * @returns {import('../../src/xml').SistemaInformatico}
 */
function softwareFrom(spec) {
  return {
    nombreRazon: spec.legalName,
    nif: spec.nif,
    nombreSistemaInformatico: spec.systemName,
    idSistemaInformatico: spec.systemId,
    version: spec.version,
    numeroInstalacion: spec.installation,
    tipoUsoPosibleSoloVerifactu: spec.solo,
    tipoUsoPosibleMultiOT: spec.multi,
    indicadorMultiplesOT: spec.indicador,
  };
}

const softwareSpec = fc.record({
  legalName: phrase,
  nif,
  systemName: text(WORDS, 1, 30),
  systemId: text(WORDS, 1, 2),
  version: text(SERIE, 1, 20),
  installation: text(SERIE, 1, 20),
  solo: flag,
  multi: flag,
  indicador: flag,
});

/**
 * @param {{nif: string, numSerie: string, instant: import('./clock').Instant, tipoFactura: string, huella: string|null, previousNif: string, previousSerie: string, previousInstant: import('./clock').Instant, rows: import('../../src/xml').VatBreakdownRow[], legalName: string, description: string, ref: string, software: SoftwareSpec}} spec
 * @returns {import('../../src/xml').AltaXml}
 */
function altaDocumentFrom(spec) {
  const fields = altaFieldsFrom({
    nif: spec.nif,
    numSerie: spec.numSerie,
    instant: spec.instant,
    tipoFactura: spec.tipoFactura,
    quotaCents: 0,
    totalCents: 0,
    huella: spec.huella,
  });
  const totals = totalsFrom(spec.rows);
  /** @type {import('../../src/hash').AltaHashFields} */
  const hashed = {...fields, cuotaTotal: totals.cuotaTotal, importeTotal: totals.importeTotal};
  const previous = spec.huella == null ? null : {
    idEmisorFactura: spec.previousNif,
    numSerieFactura: spec.previousSerie,
    fechaExpedicionFactura: formatExpeditionDate(fakeClock(spec.previousInstant).issueDate()),
    huella: spec.huella,
  };
  return {
    idEmisorFactura: hashed.idEmisorFactura,
    numSerieFactura: hashed.numSerieFactura,
    fechaExpedicionFactura: hashed.fechaExpedicionFactura,
    tipoFactura: hashed.tipoFactura,
    cuotaTotal: hashed.cuotaTotal,
    importeTotal: hashed.importeTotal,
    fechaHoraHusoGenRegistro: hashed.fechaHoraHusoGenRegistro,
    hash: hashRegistroAlta(hashed),
    nombreRazonEmisor: spec.legalName,
    descripcionOperacion: spec.description,
    refExterna: spec.ref,
    breakdown: spec.rows,
    previous,
    software: softwareFrom(spec.software),
  };
}

/**
 * @param {{nif: string, numSerie: string, instant: import('./clock').Instant, huella: string|null, previousNif: string, previousSerie: string, previousInstant: import('./clock').Instant, ref: string, software: SoftwareSpec}} spec
 * @returns {import('../../src/xml').AnulacionXml}
 */
function anulacionDocumentFrom(spec) {
  const fields = anulacionFieldsFrom(spec);
  const previous = spec.huella == null ? null : {
    idEmisorFactura: spec.previousNif,
    numSerieFactura: spec.previousSerie,
    fechaExpedicionFactura: formatExpeditionDate(fakeClock(spec.previousInstant).issueDate()),
    huella: spec.huella,
  };
  return {
    idEmisorFacturaAnulada: fields.idEmisorFacturaAnulada,
    numSerieFacturaAnulada: fields.numSerieFacturaAnulada,
    fechaExpedicionFacturaAnulada: fields.fechaExpedicionFacturaAnulada,
    fechaHoraHusoGenRegistro: fields.fechaHoraHusoGenRegistro,
    hash: hashRegistroAnulacion(fields),
    refExterna: spec.ref,
    previous,
    software: softwareFrom(spec.software),
  };
}

const altaDocument = fc.record({
  nif,
  numSerie: serie,
  instant,
  tipoFactura,
  huella: fc.option(huella, {nil: null}),
  previousNif: nif,
  previousSerie: serie,
  previousInstant: instant,
  rows: fc.array(vatRow, {minLength: 1, maxLength: 4}),
  legalName: phrase,
  description: phrase,
  ref: serie,
  software: softwareSpec,
}).map(altaDocumentFrom);

const anulacionDocument = fc.record({
  nif,
  numSerie: serie,
  instant,
  huella: fc.option(huella, {nil: null}),
  previousNif: nif,
  previousSerie: serie,
  previousInstant: instant,
  ref: serie,
  software: softwareSpec,
}).map(anulacionDocumentFrom);

/**
 * @typedef {object} IssuedEvent
 * @property {number} schemaVersion
 * @property {string} invoiceId
 * @property {string} type
 * @property {string} invoiceNumber
 * @property {string} issueDate
 * @property {string} issuedAt
 * @property {{nif: string, legalName: string, address: {country: string}}} issuer
 * @property {{position: number, name: string, amountCents: number}[]} lines
 * @property {{kind: string, percent: number, cause: null, baseCents: number, quotaCents: number, grossCents: number}[]} vatBreakdown
 * @property {number} totalCents
 * @property {number} vatTotalCents
 */

/**
 * @typedef {object} CancelledEvent
 * @property {number} schemaVersion
 * @property {string} invoiceId
 * @property {string} type
 * @property {string} invoiceNumber
 * @property {string} issueDate
 * @property {{nif: string, legalName: string, address: {country: string}}} issuer
 * @property {string} cancelledAt
 */

/**
 * @typedef {object} ChainCommand
 * @property {'ALTA'|'ANULACION'} kind
 * @property {IssuedEvent|CancelledEvent} event
 */

/**
 * A legal series of issues and cancellations. A cancellation is only emitted for
 * an invoice that already has an alta and does not yet have an anulación.
 * Timestamps come from one fake clock, one second apart.
 * @param {{instant: import('./clock').Instant, nif: string, legalName: string, lineName: string, invoices: {percent: number, baseCents: number, quotaCents: number}[], choices: number[]}} spec
 * @returns {ChainCommand[]}
 */
function registrationSequenceFrom(spec) {
  const clock = fakeClock(spec.instant);
  /** @type {ChainCommand[]} */
  const commands = [];
  /** @type {IssuedEvent[]} */
  const open = [];
  let next = 0;
  for (let step = 0; step < spec.choices.length; step += 1) {
    const at = clock.plusSeconds(step);
    const canIssue = next < spec.invoices.length;
    const canCancel = open.length > 0;
    const issue = canIssue && (spec.choices[step] % 2 === 0 || !canCancel);
    if (!issue && !canCancel) break;
    if (issue) {
      const body = spec.invoices[next];
      const gross = body.baseCents + body.quotaCents;
      /** @type {IssuedEvent} */
      const event = {
        schemaVersion: 1,
        invoiceId: `id-${String(next).padStart(4, '0')}`,
        type: 'F2',
        invoiceNumber: `S${String(next + 1).padStart(6, '0')}`,
        issueDate: at.issueDate(),
        issuedAt: requireTimestamp(at.timestamp(), 'issuedAt'),
        issuer: {
          nif: spec.nif,
          legalName: spec.legalName,
          address: {country: 'ES'},
        },
        lines: [{position: 0, name: spec.lineName, amountCents: gross}],
        vatBreakdown: [{
          kind: 'S1',
          percent: body.percent,
          cause: null,
          baseCents: body.baseCents,
          quotaCents: body.quotaCents,
          grossCents: gross,
        }],
        totalCents: gross,
        vatTotalCents: body.quotaCents,
      };
      commands.push({kind: 'ALTA', event});
      open.push(event);
      next += 1;
    } else {
      const pick = spec.choices[step] % open.length;
      const issued = open.splice(pick, 1)[0];
      if (!issued) break;
      /** @type {CancelledEvent} */
      const event = {
        schemaVersion: 1,
        invoiceId: issued.invoiceId,
        type: 'F2',
        invoiceNumber: issued.invoiceNumber,
        issueDate: issued.issueDate,
        issuer: issued.issuer,
        cancelledAt: requireTimestamp(at.timestamp(), 'cancelledAt'),
      };
      commands.push({kind: 'ANULACION', event});
    }
  }
  return commands;
}

const registrationSequence = fc.record({
  instant,
  nif,
  legalName: phrase,
  lineName: phrase,
  invoices: fc.array(fc.record({
    percent: fc.integer({min: 0, max: 999}),
    baseCents: cents,
    quotaCents: cents,
  }), {minLength: 1, maxLength: 5}),
  choices: fc.array(fc.integer({min: 0, max: 20}), {minLength: 1, maxLength: 10}),
}).map(registrationSequenceFrom);

module.exports = {
  ALTA_KEYS,
  ANULACION_KEYS,
  javaTrimPad,
  altaFields,
  anulacionFields,
  altaFieldChange,
  anulacionFieldChange,
  altaDocument,
  anulacionDocument,
  registrationSequence,
  instant,
};
