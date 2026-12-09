'use strict';

/**
 * Reads the registro XML this plugin writes, enough to round-trip it through
 * `buildRegistroAlta` / `buildRegistroAnulacion`. Not a general XML parser.
 * @typedef {object} SfNode
 * @property {string} name
 * @property {string|null} text
 * @property {SfNode[]} children
 */

/**
 * @param {string} value
 * @returns {string}
 */
function unescapeText(value) {
  return value
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'");
}

/**
 * @param {string} xml
 * @returns {SfNode}
 */
function parseSf(xml) {
  /** @type {SfNode} */
  const root = {name: '#root', text: null, children: []};
  /** @type {SfNode[]} */
  const stack = [root];
  const token = /<\/sf:([A-Za-z0-9]+)>|<sf:([A-Za-z0-9]+)(?:\s[^>]*)?>|([^<]+)/g;
  let match;
  while ((match = token.exec(xml))) {
    if (match[1]) {
      const node = stack.pop();
      if (!node || node.name !== match[1]) {
        throw new Error(`verifactu: xml closed ${match[1]} but ${node ? node.name : 'nothing'} was open`);
      }
    } else if (match[2]) {
      /** @type {SfNode} */
      const node = {name: match[2], text: null, children: []};
      const parent = stack[stack.length - 1];
      if (!parent) throw new Error('verifactu: xml has no open element');
      parent.children.push(node);
      stack.push(node);
    } else if (match[3] && match[3].trim() !== '') {
      const current = stack[stack.length - 1];
      if (!current) throw new Error('verifactu: xml text outside an element');
      const text = unescapeText(match[3]);
      current.text = current.text == null ? text : current.text + text;
    }
  }
  if (stack.length !== 1) throw new Error('verifactu: xml ended inside an element');
  const doc = root.children[0];
  if (!doc) throw new Error('verifactu: xml has no root');
  return doc;
}

/**
 * @param {SfNode} node
 * @param {string} name
 * @returns {SfNode}
 */
function child(node, name) {
  const found = node.children.find(item => item.name === name);
  if (!found) throw new Error(`verifactu: xml has no ${name}`);
  return found;
}

/**
 * @param {SfNode} node
 * @param {string} name
 * @returns {string}
 */
function childText(node, name) {
  const found = child(node, name);
  if (found.text == null) throw new Error(`verifactu: xml ${name} has no text`);
  return found.text;
}

/**
 * @param {string} text
 * @returns {number}
 */
function parseAmount(text) {
  const match = /^(-?)(\d+)\.(\d{2})$/.exec(text);
  if (!match) throw new Error(`verifactu: xml amount ${text}`);
  const sign = match[1] === '-' ? -1 : 1;
  return sign * (Number(match[2]) * 100 + Number(match[3]));
}

/**
 * @param {SfNode} node
 * @returns {import('../../src/xml').RegistroAnterior}
 */
function parsePrevious(node) {
  return {
    idEmisorFactura: childText(node, 'IDEmisorFactura'),
    numSerieFactura: childText(node, 'NumSerieFactura'),
    fechaExpedicionFactura: childText(node, 'FechaExpedicionFactura'),
    huella: childText(node, 'Huella'),
  };
}

/**
 * @param {SfNode} node
 * @returns {import('../../src/xml').RegistroAnterior|null}
 */
function parseEncadenamiento(node) {
  if (node.children.some(item => item.name === 'PrimerRegistro')) return null;
  return parsePrevious(child(node, 'RegistroAnterior'));
}

/**
 * @param {SfNode} node
 * @returns {import('../../src/xml').SistemaInformatico}
 */
function parseSoftware(node) {
  const solo = childText(node, 'TipoUsoPosibleSoloVerifactu');
  const multi = childText(node, 'TipoUsoPosibleMultiOT');
  const indicador = childText(node, 'IndicadorMultiplesOT');
  if (solo !== 'S' && solo !== 'N') throw new Error('verifactu: xml TipoUsoPosibleSoloVerifactu');
  if (multi !== 'S' && multi !== 'N') throw new Error('verifactu: xml TipoUsoPosibleMultiOT');
  if (indicador !== 'S' && indicador !== 'N') throw new Error('verifactu: xml IndicadorMultiplesOT');
  return {
    nombreRazon: childText(node, 'NombreRazon'),
    nif: childText(node, 'NIF'),
    nombreSistemaInformatico: childText(node, 'NombreSistemaInformatico'),
    idSistemaInformatico: childText(node, 'IdSistemaInformatico'),
    version: childText(node, 'Version'),
    numeroInstalacion: childText(node, 'NumeroInstalacion'),
    tipoUsoPosibleSoloVerifactu: solo,
    tipoUsoPosibleMultiOT: multi,
    indicadorMultiplesOT: indicador,
  };
}

/**
 * @param {SfNode} node
 * @returns {import('../../src/xml').VatBreakdownRow}
 */
function parseDetalle(node) {
  const baseCents = parseAmount(childText(node, 'BaseImponibleOimporteNoSujeto'));
  const exenta = node.children.find(item => item.name === 'OperacionExenta');
  if (exenta) {
    if (exenta.text == null) throw new Error('verifactu: xml OperacionExenta has no text');
    return {kind: 'E', percent: 0, cause: exenta.text, baseCents, quotaCents: 0};
  }
  const code = childText(node, 'CalificacionOperacion');
  if (code === 'N1' || code === 'N2') {
    return {kind: 'N', percent: 0, cause: code, baseCents, quotaCents: 0};
  }
  if (code === 'S1') {
    return {
      kind: 'S1',
      percent: Number(childText(node, 'TipoImpositivo')),
      cause: null,
      baseCents,
      quotaCents: parseAmount(childText(node, 'CuotaRepercutida')),
    };
  }
  throw new Error(`verifactu: xml VAT row ${code}`);
}

/**
 * @param {string} xml
 * @returns {import('../../src/xml').AltaXml}
 */
function parseRegistroAlta(xml) {
  const root = parseSf(xml);
  if (root.name !== 'RegistroAlta') throw new Error(`verifactu: xml root ${root.name}`);
  const idFactura = child(root, 'IDFactura');
  const desglose = child(root, 'Desglose');
  return {
    idEmisorFactura: childText(idFactura, 'IDEmisorFactura'),
    numSerieFactura: childText(idFactura, 'NumSerieFactura'),
    fechaExpedicionFactura: childText(idFactura, 'FechaExpedicionFactura'),
    tipoFactura: childText(root, 'TipoFactura'),
    cuotaTotal: childText(root, 'CuotaTotal'),
    importeTotal: childText(root, 'ImporteTotal'),
    fechaHoraHusoGenRegistro: childText(root, 'FechaHoraHusoGenRegistro'),
    hash: childText(root, 'Huella'),
    nombreRazonEmisor: childText(root, 'NombreRazonEmisor'),
    descripcionOperacion: childText(root, 'DescripcionOperacion'),
    refExterna: childText(root, 'RefExterna'),
    breakdown: desglose.children.filter(item => item.name === 'DetalleDesglose').map(parseDetalle),
    previous: parseEncadenamiento(child(root, 'Encadenamiento')),
    software: parseSoftware(child(root, 'SistemaInformatico')),
  };
}

/**
 * @param {string} xml
 * @returns {import('../../src/xml').AnulacionXml}
 */
function parseRegistroAnulacion(xml) {
  const root = parseSf(xml);
  if (root.name !== 'RegistroAnulacion') throw new Error(`verifactu: xml root ${root.name}`);
  const idFactura = child(root, 'IDFactura');
  return {
    idEmisorFacturaAnulada: childText(idFactura, 'IDEmisorFacturaAnulada'),
    numSerieFacturaAnulada: childText(idFactura, 'NumSerieFacturaAnulada'),
    fechaExpedicionFacturaAnulada: childText(idFactura, 'FechaExpedicionFacturaAnulada'),
    fechaHoraHusoGenRegistro: childText(root, 'FechaHoraHusoGenRegistro'),
    hash: childText(root, 'Huella'),
    refExterna: childText(root, 'RefExterna'),
    previous: parseEncadenamiento(child(root, 'Encadenamiento')),
    software: parseSoftware(child(root, 'SistemaInformatico')),
  };
}

/**
 * @param {import('../../src/xml').AltaXml} doc
 * @returns {import('../../src/hash').AltaHashFields}
 */
function altaHashFields(doc) {
  return {
    idEmisorFactura: doc.idEmisorFactura,
    numSerieFactura: doc.numSerieFactura,
    fechaExpedicionFactura: doc.fechaExpedicionFactura,
    tipoFactura: doc.tipoFactura,
    cuotaTotal: doc.cuotaTotal,
    importeTotal: doc.importeTotal,
    huella: doc.previous ? doc.previous.huella : null,
    fechaHoraHusoGenRegistro: doc.fechaHoraHusoGenRegistro,
  };
}

/**
 * @param {import('../../src/xml').AnulacionXml} doc
 * @returns {import('../../src/hash').AnulacionHashFields}
 */
function anulacionHashFields(doc) {
  return {
    idEmisorFacturaAnulada: doc.idEmisorFacturaAnulada,
    numSerieFacturaAnulada: doc.numSerieFacturaAnulada,
    fechaExpedicionFacturaAnulada: doc.fechaExpedicionFacturaAnulada,
    huella: doc.previous ? doc.previous.huella : null,
    fechaHoraHusoGenRegistro: doc.fechaHoraHusoGenRegistro,
  };
}

module.exports = {
  parseAmount,
  parseRegistroAlta,
  parseRegistroAnulacion,
  altaHashFields,
  anulacionHashFields,
};
