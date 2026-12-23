const { createHash } = require('node:crypto');
const { dirname } = require('node:path');

const MAX_PDF_BYTES = 2 * 1024 * 1024;
const MAX_PDF_PAGES = 8;
const GRAN_BERTA_CUIT = '33715736549';
const hashFiscalInvoice = ({ issuerCuit, recipientCuit, number }) =>
  createHash('sha256').update([issuerCuit, recipientCuit, number].join('|')).digest('hex');

const normalize = value => value.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase().replace(/\s+/g, ' ').trim();
const digits = value => String(value ?? '').replace(/\D/g, '');
const validCuit = value => {
  if (!/^\d{11}$/.test(value)) return false;
  const sum = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2].reduce((sum, factor, index) => sum + Number(value[index]) * factor, 0);
  return /^([23]\d)/.test(value) && (11 - sum % 11) % 11 === Number(value[10]);
};

// ARCA displays amounts with decimal commas, with or without grouped thousands.
const amountPattern = '(\\d{1,3}(?:\\.\\d{3})+,\\d{2}|\\d+,\\d{2})(?!\\d)';
const amount = value => Number(value.replace(/[.,]/g, ''));
function amountsAfter(text, label) {
  return [...text.matchAll(new RegExp('(?:' + label + ')\\s*:?\\s*(?:ARS\\s*)?\\$?\\s*' + amountPattern, 'g'))]
    .map(match => amount(match[1]));
}
function unique(values) {
  const distinct = [...new Set(values)];
  return distinct.length === 1 ? distinct[0] : undefined;
}

// Explicit opt-in: keep the authorization code in worker memory only.
function arcaFields(text) {
  const codes = [...text.matchAll(/\b(CAEA?)\s*(?:(?:NRO\.?|N[°º])\s*)?:?\s*(\d{14})\b/g)];
  const dates = [...text.matchAll(/\bFECHA\s+(?:DE\s+)?EMISION\s*:?\s*(\d{2})[/-](\d{2})[/-](\d{4})\b/g)];
  const code = unique(codes.map(m => m[1] + ':' + m[2]));
  const date = unique(dates.map(m => m[3] + '-' + m[2] + '-' + m[1]));
  if (!code || !date || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) return null;
  const [mode, authorization] = code.split(':');
  return { mode, authorization, date: date.replaceAll('-', '') };
}

function parsePage(page, forArca) {
  const text = normalize(page);
  const otherDocument = page.split(/\r?\n/).map(normalize).some(line =>
    /^(?:NOTA DE (?:CREDITO|DEBITO)|PRESUPUESTO|(?:FACTURA )?PROFORMA)(?:\s+[ABCM])?(?:\s*(?:(?:N[°º]|NRO\.?|NUMERO)\s*:?\s*)?\d+(?:\s*-\s*\d+)?|\s+(?:COD|NRO)\b.*)?$/.test(line)
    || /^(?:[ABCM]\s+COD(?:IGO)?\.?\s*:?\s*\d+\s+)?FACTURA\s+PROFORMA\b/.test(line));
  if (!/\bFACTURA\b/.test(text) || otherDocument) return null;
  const code = text.match(/\bCOD(?:IGO)?\.?\s*:?\s*0*(1|6|11|51|201|206|211)\b/)?.[1];
  const types = { 1: 'A', 6: 'B', 11: 'C', 51: 'M', 201: 'FCE-A', 206: 'FCE-B', 211: 'FCE-C' };
  const printedType = text.match(/\bFACTURA\s+(?:TIPO\s+)?([ABCM])\b/)?.[1];
  const type = types[code] || printedType;
  if (printedType && type && !type.endsWith(printedType)) return null;
  const pos = text.match(/\b(?:PUNTO DE VENTA|PTO\.?\s*(?:DE\s+)?VTA\.?)\s*:?\s*(\d{1,5})\b/)?.[1];
  const seq = text.match(/\b(?:COMP\.?\s*(?:NRO|N[°º]|NUMERO)\.?|NRO\.?\s*(?:DE\s+)?COMPROBANTE)\s*:?\s*(\d{1,8})\b/)?.[1];
  if (!type || !Number(pos) || !Number(seq)) return null;
  const number = type + ' ' + pos.padStart(5, '0') + '-' + seq.padStart(8, '0');

  const cuit = '(\\d{2}[\\s.-]?\\d{8}[\\s.-]?\\d)(?!\\d)';
  const explicit = role => digits(text.match(new RegExp('\\b(?:CUIT\\s+(?:DEL\\s+)?' + role + '|' + role + '\\s+(?:C\\.?U\\.?I\\.?T\\.?)?)\\s*:?\\s*' + cuit))?.[1]);
  const labeled = [...text.matchAll(new RegExp('\\bC\\.?U\\.?I\\.?T\\.?\\s*:?\\s*' + cuit, 'g'))]
    .map(match => digits(match[1]));
  const issuerCuit = explicit('EMISOR') || (labeled.length === 2 ? labeled[0] : '');
  const recipientCuit = explicit('RECEPTOR') || (labeled.length === 2 ? labeled[1] : '');
  const totalCents = unique(amountsAfter(text, '\\bIMPORTE\\s+TOTAL(?!\\s+(?:SIN|DE|IVA))'));
  const netTaxableValues = amountsAfter(text, '\\bIMPORTE\\s+NETO\\s+GRAVADO(?:\\s+C\\/\\s*DTO\\.?)?');
  const netTaxable = unique(netTaxableValues);
  const extraAmounts = [
    amountsAfter(text, '\\bIMPORTE\\s+(?:NETO\\s+)?NO\\s+GRAVADO'),
    amountsAfter(text, '\\bIMPORTE\\s+(?:DE\\s+)?(?:OPERACIONES\\s+)?EXENT[OA]S?'),
    amountsAfter(text, '\\bIMPORTE\\s+OTROS\\s+TRIBUTOS'),
  ];
  const taxTotal = amountsAfter(text, '\\b(?:IVA TOTAL|TOTAL IVA|IMPORTE IVA|IVA CONTENIDO)');
  const taxRates = [...text.matchAll(new RegExp('\\bIVA\\s+(\\d+(?:[.,]\\d+)?)\\s*%\\s*:?\\s*(?:ARS\\s*)?\\$?\\s*' + amountPattern, 'g'))];
  const taxes = new Map();
  let conflict = netTaxableValues.length > 0 && netTaxable === undefined;
  for (const [, rate, value] of taxRates) {
    const key = Number(rate.replace(',', '.')), cents = amount(value);
    if (taxes.has(key) && taxes.get(key) !== cents) conflict = true;
    taxes.set(key, cents);
  }
  const ivaByRates = taxes.size ? [...taxes.values()].reduce((sum, value) => sum + value, 0) : undefined;
  const vatCents = unique(taxTotal) ?? ivaByRates ?? (type.endsWith('C') ? 0 : undefined);
  if ((taxTotal.length && unique(taxTotal) === undefined) || (taxTotal.length && taxes.size && vatCents !== ivaByRates)
    || (type.endsWith('C') && vatCents !== 0)) conflict = true;

  const foreign = /\b(?:USD|U\$S|US\$|DOLARES|EUR|EUROS)\b|\bMONEDA\s*:?\s*(?!ARS\b|PESOS\b)[A-Z]{3}\b/.test(text);
  const hasIdentification = /\bCAE[AE]?\s*(?:(?:NRO\.?|N[°º])\s*)?:?\s*\d{14}\b/.test(text);
  const extras = extraAmounts.map(values => values.length ? unique(values) : 0);
  const netReconciled = netTaxable === undefined || extras.every(value => value !== undefined)
    && Math.abs(netTaxable + extras.reduce((sum, value) => sum + value, 0) + vatCents - totalCents) <= 1;
  const taxValid = Number.isSafeInteger(totalCents) && Number.isSafeInteger(vatCents) && vatCents >= 0 && totalCents > vatCents
    && netReconciled && !conflict;
  return { number, issuerCuit, recipientCuit, hasIdentification, foreign, taxValid,
    ...(forArca ? { arca: arcaFields(text) } : {}),
    ...(taxValid ? { totalCents, vatCents, netCents: totalCents - vatCents } : {}) };
}

function readInvoicePages(pages, { forArca = false } = {}) {
  if (!pages.some(page => page.replace(/\s/g, '').length > 20)) return { issue: 'no_text' };
  const parsed = pages.map(page => parsePage(page, forArca)).filter(Boolean);
  const complete = parsed.filter(page => page.hasIdentification);
  if (!complete.length || new Set(parsed.map(page => page.number)).size !== 1) return { issue: 'unrecognized' };
  const first = complete[0];
  if (complete.some(page => JSON.stringify(page) !== JSON.stringify(first))) return { issue: 'unrecognized' };
  const { issuerCuit, recipientCuit, number } = first;
  if (!validCuit(issuerCuit)) return { issue: 'issuer_unreadable', number, ...(validCuit(recipientCuit) ? { recipientCuit } : {}) };
  if (!validCuit(recipientCuit)) return { issue: 'recipient_unreadable', issuerCuit, number };
  if (first.foreign) return { issue: 'foreign_currency', issuerCuit, recipientCuit, number };
  if (!first.taxValid) return { issue: 'ambiguous_amount', issuerCuit, recipientCuit, number };
  return { ...(forArca ? { arca: first.arca } : {}), issuerCuit, recipientCuit, number, netCents: first.netCents, vatCents: first.vatCents, totalCents: first.totalCents };
}

// Electronic A layout with a header folio and a labelled totals table.
function parseElectronicA(page) {
  const lines = page.split('\n').map(normalize);
  const compact = lines.map(line => line.replace(/\s/g, ''));
  const single = regex => {
    const matches = compact.map(line => line.match(regex)).filter(Boolean);
    return matches.length === 1 ? matches[0] : null;
  };
  if (!single(/^AFACTURAELECTRONICA$/) || !single(/^COD\.?N[°º]?:?0*1$/)
    || compact.some(line => /^(?:NOTADE(?:CREDITO|DEBITO)|PROFORMA|FACTURAPROFORMA|MONEDA:?(?:USD|EUR))/.test(line))) return null;
  const folio = single(/^N[°º]:?A(\d{5})-(\d{8})$/);
  const recipient = compact.findIndex(line => /^SENOR\/ES:GRANBERTASRL(?:CUENTA|$)/.test(line));
  const cuits = compact.flatMap((line, index) => {
    const match = line.match(/C\.U\.I\.T\.:?(\d{2}-\d{8}-\d)(?!\d)/);
    return match ? [{ index, value: digits(match[1]) }] : [];
  });
  const footerPattern = /^SUBTOTALDESC0[.,]00%SUBTOTALIVAINSCRIPTOTOTAL$/;
  const footer = single(footerPattern) ? compact.findIndex(line => footerPattern.test(line)) : -1;
  const cae = single(/^C\.A\.E\.:?(\d{14})$/);
  if (!folio || !Number(folio[1]) || !Number(folio[2]) || recipient < 0 || !cae || cuits.length !== 2
    || cuits[0].index >= recipient || cuits[1].index <= recipient || cuits[1].value !== GRAN_BERTA_CUIT
    || !validCuit(cuits[0].value) || footer <= cuits[1].index || !lines[footer + 1]) return null;
  // The zero-discount table prints the base twice, followed by IVA and total.
  const money = /(\d{1,3}(?:\s*,\s*\d{3})+|\d+)\s*\.\s*(\d{2})/.source;
  const match = lines[footer + 1].match(new RegExp('^' + Array(4).fill(money).join('\\s+') + '$'));
  if (!match) return null;
  const values = [1, 3, 5, 7].map(i => Number(match[i].replace(/[\s,]/g, '') + match[i + 1]));
  const [beforeDiscount, netCents, vatCents, totalCents] = values;
  if (!values.every(Number.isSafeInteger) || netCents <= 0 || beforeDiscount !== netCents
    || vatCents <= 0 || totalCents !== netCents + vatCents) return null;
  return { authorization: cae[1], invoice: { number: 'A ' + folio[1] + '-' + folio[2], issuerCuit: cuits[0].value,
    recipientCuit: cuits[1].value, netCents, vatCents, totalCents } };
}

function readElectronicACopies(pages) {
  const copies = pages.map(parseElectronicA);
  const first = copies[0];
  return first && copies.every(copy => copy && JSON.stringify(copy) === JSON.stringify(first)) ? first.invoice : null;
}

function visualText(items, joinGlyphs = false) {
  const rows = [];
  for (const item of items.filter(item => typeof item.str === 'string' && item.str.trim())
    .sort((a, b) => b.transform[5] - a.transform[5])) {
    const y = item.transform[5];
    if (!rows.length || Math.abs(rows.at(-1).y - y) > 3) rows.push({ y, items: [] });
    rows.at(-1).items.push(item);
  }
  return rows.map(row => {
    const ordered = row.items.sort((a, b) => a.transform[4] - b.transform[4]);
    if (!joinGlyphs) return ordered.map(item => item.str).join(' ');
    let previous, text = '';
    for (const item of ordered) {
      if (previous) {
        const gap = item.transform[4] - previous.transform[4] - previous.width;
        const narrow = previous.str.length === 1 || item.str.length === 1;
        const sameBaseline = Math.abs(previous.transform[5] - item.transform[5]) < 0.4;
        const sameHeight = item.height > 0 && Math.abs(previous.height - item.height) < 0.4;
        const tolerance = Math.min(0.8, item.height * 0.08);
        // Join adjacent glyphs only. Keep the spaces between words and columns
        // and leave out overlapping glyphs from this recovery rule.
        if (!narrow || !sameBaseline || !sameHeight || gap < -0.25 || gap > tolerance) text += ' ';
      }
      text += item.str;
      previous = item;
    }
    return text;
  }).join('\n');
}

async function readExpenseInvoicePdf(bytes, options) {
  if (bytes.length > MAX_PDF_BYTES || bytes.subarray(0, 5).toString() !== '%PDF-') return { issue: 'invalid_pdf' };
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const resources = dirname(require.resolve('pdfjs-dist/package.json')).replace(/\\/g, '/');
  const loading = getDocument({ data: new Uint8Array(bytes), disableFontFace: true, isEvalSupported: false, enableXfa: false,
    standardFontDataUrl: resources + '/standard_fonts/', cMapUrl: resources + '/cmaps/', cMapPacked: true });
  try {
    const document = await loading.promise;
    if (document.numPages > MAX_PDF_PAGES) return { issue: 'too_many_pages' };
    const pages = [], glyphPages = [];
    for (let index = 1; index <= document.numPages; index++) {
      const page = await document.getPage(index);
      const { items } = await page.getTextContent();
      if (items.length > 12000) return { issue: 'unrecognized' };
      pages.push(visualText(items));
      glyphPages.push(visualText(items, true));
    }
    const standard = readInvoicePages(pages, options);
    if (!['unrecognized', 'issuer_unreadable', 'recipient_unreadable'].includes(standard.issue)) return standard;
    const restored = readInvoicePages(glyphPages, options);
    const recovered = !restored.issue ? restored : readElectronicACopies(glyphPages);
    if (!recovered) return standard;
    for (const field of ['issuerCuit', 'recipientCuit', 'number']) {
      if (standard[field] && standard[field] !== recovered[field]) return standard;
    }
    return recovered;
  } catch {
    return { issue: 'invalid_pdf' };
  } finally {
    await loading.destroy();
  }
}

module.exports = { GRAN_BERTA_CUIT, MAX_PDF_BYTES, digits, validCuit, hashFiscalInvoice, readExpenseInvoicePdf, readInvoicePages };
