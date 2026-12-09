'use strict';

const {createHash} = require('node:crypto');

/**
 * Independent reading of AEAT huella spec v0.1.2. This file does not load the hash module.
 * Java `String.trim()` drops code points `<= U+0020` from both ends. SHA-256 is the
 * UTF-8 bytes of the canonical string, written as 64 uppercase hex characters.
 * Field order is the spec order, joined by `&`.
 */

/**
 * @param {string} value
 * @returns {string}
 */
function trimJava(value) {
  let start = 0;
  let end = value.length;
  while (start < end && value.charCodeAt(start) <= 0x20) start += 1;
  while (end > start && value.charCodeAt(end - 1) <= 0x20) end -= 1;
  return value.slice(start, end);
}

/**
 * @param {string} name
 * @param {string|null|undefined} value
 * @param {boolean} required
 * @returns {string}
 */
function pair(name, value, required) {
  const text = value == null ? '' : trimJava(value);
  if (required && text === '') throw new Error(`aeat reference: ${name} is required`);
  return `${name}=${text}`;
}

/**
 * @param {string} input
 * @returns {string}
 */
function sha256Upper(input) {
  return createHash('sha256').update(Buffer.from(input, 'utf8')).digest('hex').toUpperCase();
}

/**
 * @param {import('../../src/hash').AltaHashFields} fields
 * @returns {{input: string, hash: string}}
 */
function referenceAlta(fields) {
  const input = [
    pair('IDEmisorFactura', fields.idEmisorFactura, true),
    pair('NumSerieFactura', fields.numSerieFactura, true),
    pair('FechaExpedicionFactura', fields.fechaExpedicionFactura, true),
    pair('TipoFactura', fields.tipoFactura, true),
    pair('CuotaTotal', fields.cuotaTotal, true),
    pair('ImporteTotal', fields.importeTotal, true),
    pair('Huella', fields.huella, false),
    pair('FechaHoraHusoGenRegistro', fields.fechaHoraHusoGenRegistro, true),
  ].join('&');
  return {input, hash: sha256Upper(input)};
}

/**
 * @param {import('../../src/hash').AnulacionHashFields} fields
 * @returns {{input: string, hash: string}}
 */
function referenceAnulacion(fields) {
  const input = [
    pair('IDEmisorFacturaAnulada', fields.idEmisorFacturaAnulada, true),
    pair('NumSerieFacturaAnulada', fields.numSerieFacturaAnulada, true),
    pair('FechaExpedicionFacturaAnulada', fields.fechaExpedicionFacturaAnulada, true),
    pair('Huella', fields.huella, false),
    pair('FechaHoraHusoGenRegistro', fields.fechaHoraHusoGenRegistro, true),
  ].join('&');
  return {input, hash: sha256Upper(input)};
}

module.exports = {
  trimJava,
  referenceAlta,
  referenceAnulacion,
};
