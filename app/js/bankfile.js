// Bank export readers: bytes to text, OFX/QFX statements, CSV tables and their column mapping.
// Pure (no DOM or storage; only btc.js and money.js for a payment app's Bitcoin), so it can move into a shared kit.
// Money is read from the digits as whole cents. Whatever cannot be read is refused or held with a reason.

import { formatSats, parseSats } from './btc.js';
import { formatCents } from './money.js';

export const MAX_BYTES = 20 * 1024 * 1024;


const fail = reason => ({ ok: false, reason });
class Refusal extends Error {}
const refuse = reason => { throw new Refusal(reason); };
const attempt = work => {
  try {
    return work();
  } catch (error) {
    if (error instanceof Refusal) return fail(error.message);
    throw error;
  }
};

// ----- decoding -----

// Windows-1252 for bytes 0x80-0x9F; the five unused bytes stay control characters and are refused.
const CP1252 = '\u20ac\u0081\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u008d\u017d\u008f'
  + '\u0090\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u009d\u017e\u0178';
const BINARY = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/;
const NOT_TEXT = 'This file is not readable as text. It may be damaged, or not a CSV, OFX or QFX export.';

function latin1(bytes) {
  const parts = [];
  for (let i = 0; i < bytes.length; i += 0x8000) parts.push(String.fromCharCode(...bytes.subarray(i, i + 0x8000)));
  return parts.join('');
}

const cp1252 = bytes => latin1(bytes).replace(/[\x80-\x9f]/g, ch => CP1252[ch.charCodeAt(0) - 0x80]);

function unicode(bytes, encoding) {
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

// What an XML declaration or an OFX 1.x header says the file is written in, or null.
function declared(bytes) {
  const head = latin1(bytes.subarray(0, 1024));
  const xml = head.match(/^\s*<\?xml\s[^>]*?encoding\s*=\s*["']([A-Za-z0-9_-]+)["']/);
  if (xml) {
    const name = xml[1].toLowerCase();
    if (name === 'utf-8') return 'utf-8';
    return ['windows-1252', 'cp1252', 'iso-8859-1', 'us-ascii'].includes(name) ? 'windows-1252' : null;
  }
  if (!/^\s*OFXHEADER:/.test(head)) return null;
  const encoding = head.match(/^ENCODING:[ \t]*([\w-]+)/m)?.[1].toUpperCase();
  const charset = head.match(/^CHARSET:[ \t]*([\w-]+)/m)?.[1].toUpperCase();
  if (encoding === 'UTF-8' || encoding === 'UNICODE' || charset === 'UTF-8') return 'utf-8';
  return charset === '1252' || charset === 'ISO-8859-1' ? 'windows-1252' : null;
}

// Uint8Array or ArrayBuffer -> {ok, text, encoding}.
export function decodeBytes(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length > MAX_BYTES) return fail('This file is larger than 20 MB.');
  let text = null;
  let encoding;
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    encoding = 'utf-8';
    text = unicode(bytes.subarray(3), encoding);
  } else if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)) {
    encoding = bytes[0] === 0xff ? 'utf-16le' : 'utf-16be';
    let body = bytes.slice(2);
    if (encoding === 'utf-16be') {
      for (let i = 0; i + 1 < body.length; i += 2) [body[i], body[i + 1]] = [body[i + 1], body[i]];
    }
    text = body.length % 2 ? null : unicode(body, 'utf-16le');
  } else {
    const said = declared(bytes);
    if (said !== 'windows-1252') {
      encoding = 'utf-8';
      text = unicode(bytes, encoding);
    }
    if (text === null && said !== 'utf-8') {
      encoding = 'windows-1252';
      text = cp1252(bytes);
    }
  }
  if (text === null || BINARY.test(text)) return fail(NOT_TEXT);
  return { ok: true, text, encoding };
}

// ----- amounts and dates -----

const PLAIN_NUMBER = /^(?:(?:[1-9]\d{0,2}(?:,\d{3})+|\d+)(?:\.\d*)?|\.\d+)$/;
// OFX has no thousands separators and allows a decimal comma.
const OFX_NUMBER = /^(?:\d+(?:\.\d*|,\d{0,2})?|\.\d+|,\d{1,2})$/;
const SIGNED = /^([+-])?\s*\$?\s*([+-])?\s*([\d.,]+)\s*\$?\s*([+-])?$/;

// "-$1,234.56", "(12.34)", "12.34-" -> whole cents, or null. Nothing is rounded.
export function parseAmount(input, { ofx = false } = {}) {
  let text = String(input ?? '').trim().replaceAll('\u2212', '-');
  const bracketed = /^\(.*\)$/.test(text);
  if (bracketed) text = text.slice(1, -1).trim();
  const found = SIGNED.exec(text);
  if (!found) return null;
  const [, before, inner, number, after] = found;
  const signs = [before, inner, after].filter(Boolean);
  if (signs.length + (bracketed ? 1 : 0) > 1) return null;
  if (!(ofx ? OFX_NUMBER : PLAIN_NUMBER).test(number)) return null;
  const [whole, fraction = ''] = (ofx ? number.replace(',', '.') : number.replaceAll(',', '')).split('.');
  if (/[^0]/.test(fraction.slice(2)) || whole.length > 15) return null;
  const cents = Number(whole || '0') * 100 + Number(fraction.slice(0, 2).padEnd(2, '0'));
  if (!Number.isSafeInteger(cents)) return null;
  return (bracketed || signs[0] === '-') && cents ? -cents : cents;
}

function isoDate(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (year < 1900 || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export const DATE_FORMATS = ['YYYY-MM-DD', 'YYYYMMDD', 'MM/DD/YYYY', 'DD/MM/YYYY', 'MM/DD/YY', 'DD/MM/YY'];

// A zone is dropped with the time: the date is taken as written.
const TIME = /[ T]\d{1,2}:\d\d(?::\d\d(?:\.\d+)?)?(?: ?[AaPp][Mm])?(?: ?(?:Z|[A-Z]{2,5}|[+-]\d\d:?\d\d))?$/;
const YEAR_FIRST = /^(\d{4})([-/.])(\d\d?)\2(\d\d?)$/;
const COMPACT = /^(\d{4})(\d\d)(\d\d)$/;
const YEAR_LAST = /^(\d\d?)([-/.])(\d\d?)\2(\d{4}|\d\d)$/;

const dateText = value => String(value ?? '').trim().replace(TIME, '');
const fullYear = text => Number(text) + (text.length === 2 ? (Number(text) < 70 ? 2000 : 1900) : 0);

// 'YYYY-MM-DD' for a value written in `format` (one of DATE_FORMATS; - / . are alike), or null.
export function parseDate(value, format) {
  const text = dateText(value);
  if (format === 'YYYY-MM-DD') {
    const found = YEAR_FIRST.exec(text);
    return found ? isoDate(+found[1], +found[3], +found[4]) : null;
  }
  if (format === 'YYYYMMDD') {
    const found = COMPACT.exec(text);
    return found ? isoDate(+found[1], +found[2], +found[3]) : null;
  }
  const found = DATE_FORMATS.includes(format) && YEAR_LAST.exec(text);
  if (!found || (format.endsWith('YYYY')) !== (found[4].length === 4)) return null;
  const [month, day] = format.startsWith('MM') ? [found[1], found[3]] : [found[3], found[1]];
  return isoDate(fullYear(found[4]), +month, +day);
}

// A whole date column -> {format, candidates, reason}. `format` is null unless the values settle it.
export function detectDateFormat(values) {
  const shapes = new Set();
  let dayFirst = false;
  let monthFirst = false;
  for (const value of values) {
    const text = dateText(value);
    const last = YEAR_LAST.exec(text);
    if (YEAR_FIRST.test(text)) shapes.add('YYYY-MM-DD');
    else if (COMPACT.test(text)) shapes.add('YYYYMMDD');
    else if (last) {
      const [a, b] = [Number(last[1]), Number(last[3])];
      if (a > 12 && b > 12) continue;
      shapes.add(last[4].length === 4 ? 'YYYY' : 'YY');
      dayFirst ||= a > 12;
      monthFirst ||= b > 12;
    }
  }
  const none = reason => ({ format: null, candidates: [], reason });
  if (!shapes.size) return none('No dates could be read.');
  if (shapes.size > 1) return none('The dates are written in more than one way.');
  const [shape] = shapes;
  if (shape.includes('-') || shape === 'YYYYMMDD') return { format: shape, candidates: [shape], reason: null };
  if (dayFirst && monthFirst) return none('Some dates are day first and others month first.');
  const candidates = [`MM/DD/${shape}`, `DD/MM/${shape}`];
  if (monthFirst) return { format: candidates[0], candidates: [candidates[0]], reason: null };
  if (dayFirst) return { format: candidates[1], candidates: [candidates[1]], reason: null };
  return { format: null, candidates, reason: 'Day and month order cannot be told from these dates.' };
}

// ----- OFX / QFX -----

// The tags that hold other tags. Every other tag is a value, which SGML need not close.
const AGGREGATES = new Set(('OFX SIGNONMSGSRSV1 SONRS STATUS FI BANKMSGSRSV1 STMTTRNRS STMTRS CREDITCARDMSGSRSV1 '
  + 'CCSTMTTRNRS CCSTMTRS BANKACCTFROM CCACCTFROM BANKACCTTO CCACCTTO BANKTRANLIST BANKTRANLISTP STMTTRN STMTTRNP '
  + 'PAYEE CURRENCY ORIGCURRENCY LEDGERBAL AVAILBAL BALLIST BAL INVSTMTMSGSRSV1 INVSTMTTRNRS INVSTMTRS').split(' '));
const TOKEN = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[^<>]*\?>|<(\/?)([A-Za-z][\w.-]*)(?:\s[^<>]*?)?(\/?)>|([^<]+|<)/g;
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const DAMAGED = 'This OFX file is cut off or damaged. Download it again from the bank.';

const decodeEntities = text => text.replace(/&(#\d+|#[xX][0-9a-fA-F]+|[A-Za-z]+);/g, (whole, name) => {
  if (name[0] !== '#') return ENTITIES[name] ?? whole;
  const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : Number(name.slice(1));
  return code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : whole;
});

function ofxTree(body) {
  const root = { name: '', children: [] };
  const stack = [root];
  let leaf = null;
  TOKEN.lastIndex = 0;
  for (let found = TOKEN.exec(body); found; found = TOKEN.exec(body)) {
    const [, cdata, closing, name, selfClosing, text] = found;
    if (cdata !== undefined) {
      if (leaf) leaf.text += cdata;
    } else if (text !== undefined) {
      if (leaf) leaf.text += decodeEntities(text);
    } else if (name && closing) {
      if (leaf?.name !== name && AGGREGATES.has(name)) {
        if (stack.at(-1).name !== name) refuse(DAMAGED);
        stack.pop();
      }
      leaf = null;
    } else if (name) {
      const node = { name, children: [], text: '' };
      stack.at(-1).children.push(node);
      leaf = null;
      if (selfClosing) continue;
      if (AGGREGATES.has(name)) stack.push(node);
      else leaf = node;
    }
  }
  if (stack.length !== 1) refuse(DAMAGED);
  return root;
}

const child = (node, name) => node?.children.find(one => one.name === name);
const value = (node, name) => child(node, name)?.text.trim() ?? '';
const findAll = (node, names, into = []) => {
  for (const one of node.children) {
    if (names.includes(one.name)) into.push(one);
    else findAll(one, names, into);
  }
  return into;
};

function ofxDate(text) {
  const found = /^(\d{4})(\d\d)(\d\d)/.exec(text);
  return found ? isoDate(+found[1], +found[2], +found[3]) : null;
}

// An amount given in a currency other than the statement's, or one that cannot be told to be the same.
function otherCurrency(entry, statement) {
  const currency = child(entry, 'CURRENCY');
  if (!currency) return false;
  const symbol = value(currency, 'CURSYM').toUpperCase();
  return !symbol || symbol !== statement.toUpperCase();
}

function ofxStatement(node, org) {
  const card = node.name === 'CCSTMTRS';
  const account = child(node, card ? 'CCACCTFROM' : 'BANKACCTFROM');
  const ledger = child(node, 'LEDGERBAL');
  // How far the transactions listed go, which may be short of the date of the balance.
  const end = ofxDate(value(child(node, 'BANKTRANLIST'), 'DTEND'));
  const rows = [];
  const held = [];
  const transactions = child(node, 'BANKTRANLIST')?.children.filter(one => one.name === 'STMTTRN') ?? [];
  transactions.forEach((entry, at) => {
    const index = at + 1;
    const date = ofxDate(value(entry, 'DTPOSTED'));
    const cents = parseAmount(value(entry, 'TRNAMT'), { ofx: true });
    const memo = value(entry, 'MEMO');
    const payee = value(entry, 'NAME') || value(child(entry, 'PAYEE'), 'NAME') || memo;
    const fitid = value(entry, 'FITID');
    const reason = !date ? 'The date is missing or is not a real date.'
      : cents === null ? 'The amount is missing or cannot be read.'
        : otherCurrency(entry, value(node, 'CURDEF')) ? 'The amount is in another currency.'
          : value(entry, 'CORRECTFITID') ? 'The bank marks this as a correction of an earlier transaction.'
            : null;
    if (reason) held.push({ index, reason, payee, memo, dateText: value(entry, 'DTPOSTED'), amountText: value(entry, 'TRNAMT') });
    else rows.push({ index, date, payee, memo, cents, ...(fitid && { fitid }) });
  });
  return {
    kind: card ? 'card' : 'bank',
    accountId: value(account, 'ACCTID'),
    accountType: card ? 'CREDITCARD' : value(account, 'ACCTTYPE'),
    currency: value(node, 'CURDEF'),
    ...(org && { org }),
    ...(end && { endDate: end }),
    balanceCents: parseAmount(value(ledger, 'BALAMT'), { ofx: true }),
    balanceDate: ofxDate(value(ledger, 'DTASOF')),
    rows,
    held,
  };
}

// OFX 1.x (SGML) or 2.x (XML) text -> {ok, statements: [...]}.
export function parseOfx(text) {
  return attempt(() => {
    const start = text.search(/<OFX[\s>]/);
    if (start < 0) return fail('This is not an OFX file.');
    if (/<!(?:DOCTYPE|ENTITY)/i.test(text)) return fail('This OFX file uses a document type, which is not supported.');
    const tree = ofxTree(text.slice(start));
    if (findAll(tree, ['INVSTMTRS']).length) return fail('Investment statements cannot be imported.');
    const org = value(findAll(tree, ['FI'])[0], 'ORG');
    const statements = findAll(tree, ['STMTRS', 'CCSTMTRS']).map(node => ofxStatement(node, org));
    return statements.length ? { ok: true, statements } : fail('This file holds no bank or card statement.');
  });
}

// ----- CSV tables -----
// The reading of stray quotes follows tools/redact/redact.py.

const DELIMITERS = [',', ';', '\t', '|'];
const LINE_BREAK = /[\r\n]/g;
const MAX_LINE = 10000;
const MAX_CLOSERS = 64;
const MAX_WIDTH = 200;

const openingQuote = delim => (delim === '\t' ? / *=?"/y : /[ \t]*=?"/y);
const matchAt = (pattern, text, at) => {
  pattern.lastIndex = at;
  return pattern.exec(text)?.[0] ?? null;
};
const lines = text => text.split(/\r\n|\r|\n/);

// Where the spaces and tabs at i stop, and whether a field may end there.
function fieldEnd(text, i, delim) {
  while (i < text.length && (text[i] === ' ' || text[i] === '\t') && text[i] !== delim) i += 1;
  return [i, i === text.length || text[i] === delim || text[i] === '\r' || text[i] === '\n'];
}

// A quoted field from just after its opening quote: only a quote at the end of a field closes it.
function quotedField(text, i, delim) {
  const begin = i;
  const parts = [];
  let strays = 0;
  let end;
  let after;
  for (;;) {
    end = text.indexOf('"', i);
    if (end < 0) refuse('A quoted field is never closed.');
    parts.push(text.slice(i, end));
    i = end + 1;
    if (text[i] === '"') {
      if (!(strays % 2 && fieldEnd(text, i + 1, delim)[1])) {
        parts.push('"');
        i += 1;
        continue;
      }
      strays += 1;
      parts.push('"');
      end = i;
      i += 1;
    }
    const [stop, ends] = fieldEnd(text, i, delim);
    after = stop;
    if (ends) break;
    strays += 1;
    parts.push('"');
  }
  if (!strays) return [{ value: parts.join(''), quoted: true }, after];
  const raw = text.slice(begin, end);
  if (/[\r\n]/.test(raw)) refuse('A field with a stray quote runs over more than one line.');
  return [{ value: raw, quoted: true, stray: true }, after];
}

function readRecord(text, i, delim) {
  const opening = openingQuote(delim);
  const fields = [];
  for (;;) {
    const open = matchAt(opening, text, i);
    if (open !== null) {
      const [field, next] = quotedField(text, i + open.length, delim);
      fields.push(field);
      i = next;
    } else {
      const start = i;
      while (i < text.length && text[i] !== delim && text[i] !== '\r' && text[i] !== '\n') i += 1;
      fields.push({ value: text.slice(start, i) });
    }
    if (i < text.length && text[i] === delim) {
      i += 1;
      if (i === text.length) {
        fields.push({ value: '' });
        return { fields, next: i };
      }
      continue;
    }
    const eol = text.startsWith('\r\n', i) ? 2 : i < text.length ? 1 : 0;
    return { fields, next: i + eol };
  }
}

const blank = field => !field.value.trim();
const fits = (fields, width) => fields.length >= width && fields.slice(width).every(blank);

// Whether some quoted field could also be read another way.
function oddQuotes(fields, delim) {
  const beforeEnd = delim === '\t' ? /" *\t/ : new RegExp(`"[ \\t]*\\${delim}`);
  return fields.some(field => field.quoted && (field.stray || beforeEnd.test(field.value)));
}

// The single way to read the line at i as a row of `width` fields, or null if there is none or several.
function onlyReading(text, i, delim, width) {
  LINE_BREAK.lastIndex = i;
  const found = LINE_BREAK.exec(text);
  const end = found ? found.index : text.length;
  const line = text.slice(i, end);
  if (line.length > MAX_LINE || width > MAX_WIDTH) return null;
  const closers = [];
  for (let q = 0; q < line.length; q += 1) {
    if (line[q] === '"' && fieldEnd(line, q + 1, delim)[1]) closers.push(q);
  }
  if (closers.length > MAX_CLOSERS) return null;
  const opening = openingQuote(delim);

  // Each way to read one field at `start`: [field, where it stops].
  const choices = start => {
    const open = matchAt(opening, line, start);
    if (open === null) {
      const at = line.indexOf(delim, start);
      const stop = at < 0 ? line.length : at;
      return [[{ value: line.slice(start, stop) }, stop]];
    }
    const from = start + open.length;
    const options = [];
    for (const q of closers) {
      if (q < from) continue;
      const stop = fieldEnd(line, q + 1, delim)[0];
      const inner = line.slice(from, q);
      const stray = inner.replaceAll('""', '').includes('"');
      options.push([{ value: stray ? inner : inner.replaceAll('""', '"'), quoted: true, stray }, stop]);
      // Quote, delimiter, quote is a real boundary: no field runs across it.
      if (line.startsWith(`${delim}"`, stop)) break;
    }
    return options;
  };

  // Work backwards over the places a field can start. ways.get(start)[n] holds up to two
  // readings of the rest of the line after n fields (n stops counting at the width).
  const starts = new Set([0]);
  for (let j = 0; j < line.length; j += 1) if (line[j] === delim) starts.add(j + 1);
  const ways = new Map();
  for (const start of [...starts].sort((a, b) => b - a)) {
    const options = choices(start);
    const row = [];
    for (let done = 0; done <= width; done += 1) {
      const results = [];
      for (const [field, stop] of options) {
        if (done >= width && !blank(field)) continue;
        const count = Math.min(done + 1, width);
        if (stop === line.length) {
          if (count === width) results.push([field, null]);
        } else {
          const rest = ways.get(stop + 1)?.[count].length ?? 0;
          for (let n = 0; n < rest; n += 1) results.push([field, stop + 1]);
        }
        if (results.length > 1) break;
      }
      row.push(results.slice(0, 2));
    }
    ways.set(start, row);
  }

  if (ways.get(0)[0].length !== 1) return null;
  const fields = [];
  for (let start = 0, done = 0; start !== null; done = Math.min(done + 1, width)) {
    const [field, next] = ways.get(start)[done][0];
    fields.push(field);
    start = next;
  }
  const eol = text.startsWith('\r\n', end) ? 2 : end < text.length ? 1 : 0;
  return { fields, next: end + eol };
}

const HEADER_WORDS = new Set(('pos ach atm debit credit transfer check deposit withdrawal payment fee interest purchase '
  + 'refund online card checking savings pending posted recurring direct autopay wire mobile service charge reversal '
  + 'balance adjustment dividend cash transaction ref usd to from of for and date posting post trans amount description '
  + 'payee name memo category subcategory type number no account acct reference running available currency status '
  + 'details merchant city state country zip slip or debits credits withdrawals deposits fees original member extended '
  + 'appears as statement address code serial routing bank effective settlement value bal amt id cr dr at on in action '
  + 'symbol quantity qty price commission commissions comm run accrued settle trade shares share security investment '
  + 'principal escrow late charges unpaid total loan borrower').split(' '));

const words = text => text.toLowerCase().match(/[a-z]+/g) ?? [];
const has = (list, ...any) => any.some(word => list.includes(word));

function isHeader(fields) {
  const cells = fields.map(field => field.value.trim()).filter(Boolean);
  if (cells.length < 2 || cells.some(cell => /\d\d|^[^\p{L}\p{N}_]*\d/u.test(cell))) return false;
  let date = false;
  let money = false;
  let known = 0;
  for (const cell of cells) {
    const list = words(cell);
    if (list.length && list.every(word => HEADER_WORDS.has(word))) known += 1;
    if (list.includes('date') || (list.length === 1 && list[0] === 'posted')) date = true;
    else if (!has(list, 'number', 'no', 'id', 'reference', 'ref', 'card', 'routing', 'serial', 'zip', 'type')
      && has(list, 'amount', 'amt', 'balance', 'bal', 'debit', 'debits', 'credit', 'credits', 'withdrawal',
        'withdrawals', 'deposit', 'deposits', 'fee', 'fees')) money = true;
  }
  return date && money && 2 * known >= cells.length;
}

// Records of {fields, line}. Below a recognised header, a row the usual reading cannot fit to it
// is taken the one other way that does fit, if there is only one.
function lex(text, delim) {
  const records = [];
  let width = null;
  let line = 1;
  for (let i = 0; i < text.length;) {
    let record = null;
    let problem = null;
    try {
      record = readRecord(text, i, delim);
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      problem = error;
    }
    if (width && (problem || (!fits(record.fields, width) && oddQuotes(record.fields, delim)))) {
      record = onlyReading(text, i, delim, width) ?? record;
    } else if (width && record.fields.some(field => field.stray || (!field.quoted && field.value.includes('"')))) {
      // A repaired row that fits may still have a second reading.
      const only = onlyReading(text, i, delim, width);
      const same = only && only.fields.length === record.fields.length
        && only.fields.every((field, at) => field.value === record.fields[at].value);
      if (!same) record.unsure = true;
    }
    if (!record) throw problem;
    if (width === null && isHeader(record.fields)) width = trimmedWidth(record.fields);
    record.line = line;
    for (let at = i; at < record.next; at += 1) {
      if (text[at] === '\n' || (text[at] === '\r' && text[at + 1] !== '\n')) line += 1;
    }
    records.push(record);
    i = record.next;
  }
  return records;
}

function trimmedWidth(fields) {
  let width = fields.length;
  while (width && blank(fields[width - 1])) width -= 1;
  return width;
}

function modal(widths) {
  const counts = new Map();
  for (const width of widths) counts.set(width, (counts.get(width) ?? 0) + 1);
  let best = null;
  for (const [width, count] of counts) if (!best || count > best[1]) best = [width, count];
  return best;
}

// Rows of the commonest width, weighted by that width.
function commonWidth(widths) {
  const best = modal(widths);
  return best ? best[1] * 1000 + best[0] : 0;
}

// The size of the largest line that looks like a header for delim, quotes ignored.
function headerCells(text, delim) {
  let best = 0;
  for (const line of lines(text)) {
    const cells = line.split(delim).map(cell => ({ value: cell.trim().replace(/^"+|"+$/g, '') }));
    if (cells.length > best && isHeader(cells)) best = cells.length;
  }
  return best;
}

// How evenly delim splits the lines, ignoring anything between pairs of quotes.
const evenScore = (text, delim) => commonWidth(lines(text.replace(/"[^"\r\n]*"/g, 'q'))
  .filter(line => line.includes(delim)).map(line => line.split(delim).length));

function mostlyReadable(text, delim) {
  const having = lines(text).filter(line => line.includes(delim));
  let clean = 0;
  for (const line of having) {
    try {
      if (readRecord(line, 0, delim).fields.length > 1) clean += 1;
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
    }
  }
  return having.length > 0 && 2 * clean >= having.length;
}

function splitRecords(text) {
  let best = null;
  let bestScore = 0;
  let used = null;
  const refused = [];
  for (const delim of DELIMITERS) {
    let records;
    try {
      records = lex(text, delim);
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      if (text.includes(delim)) refused.push([delim, error]);
      continue;
    }
    const score = commonWidth(records.map(record => record.fields.length).filter(width => width > 1));
    if (score > bestScore) [best, bestScore, used] = [records, score, delim];
  }
  if (!best) {
    if (refused.length) throw refused[0][1];
    refuse('No columns were found in this file.');
  }
  // A file refused under its own delimiter must never be read under another.
  const ours = headerCells(text, used);
  for (const [delim, problem] of refused) {
    const theirs = headerCells(text, delim);
    if ((theirs && theirs >= ours) || (!theirs && !ours
      && (evenScore(text, delim) >= evenScore(text, used) || mostlyReadable(text, delim)))) throw problem;
  }
  const newlines = text.split('\n').length - 1;
  if (refused.length && bestScore < 1000 * Math.max(1, Math.floor(newlines / 2))) throw refused[0][1];
  return { records: best, delimiter: used };
}

// CSV text -> {ok, delimiter, header, headerLine, rows: [{line, cells}], held: [{line, reason, cells}]}.
export function parseCsv(text) {
  return attempt(() => {
    const { records, delimiter } = splitRecords(text);
    const at = records.findIndex(record => isHeader(record.fields));
    if (at < 0) return fail('No header row with a date and an amount was found.');
    const width = trimmedWidth(records[at].fields);
    const header = records[at].fields.slice(0, width).map(field => field.value.trim());
    const rows = [];
    const held = [];
    const below = records.slice(at + 1).filter(record => !record.fields.every(blank));
    // A row longer than the others may have shifted into the spare blank fields.
    const usual = modal(below.filter(record => fits(record.fields, width)).map(record => record.fields.length))?.[0];
    for (const { fields, line, unsure } of below) {
      const cells = fields.map(field => field.value);
      if (!fits(fields, width)) held.push({ line, reason: 'This line does not have the same columns as the header.', cells });
      else if (usual && fields.length > usual) held.push({ line, reason: 'This line has more fields than the others.', cells });
      else if (unsure) held.push({ line, reason: 'The quotes in this line can be read more than one way.', cells });
      else rows.push({ line, cells: cells.slice(0, width) });
    }
    return { ok: true, delimiter, header, headerLine: records[at].line, rows, held };
  });
}

// ----- column mapping -----

const COLUMN_KEYS = ['dateCol', 'payeeCol', 'memoCol', 'amountCol', 'outflowCol', 'inflowCol', 'idCol', 'statusCol',
  'categoryCol'];

// A payment app's export, told by its header: it is read without any column being chosen.
const PAYMENT_APP = ['Date', 'Transaction ID', 'Transaction Type', 'Currency', 'Net Amount', 'Asset Type', 'Status', 'Notes',
  'Name of sender/receiver', 'Account'];
export const isPaymentApp = header => PAYMENT_APP.every(name => header.includes(name));
// What its Account column says for the app's own balance; anything else is a card or a bank.
const OWN_BALANCE = /\bbalance\b|^(your )?cash( app)?$/i;
// Money moved in or out of the balance, though the column names the bank at the other end.
const TO_OR_FROM_BANK = /deposit|cash ?(out|in)\b|add cash|withdraw/i;

const isTrade = type => /bitcoin/i.test(type) && /\b(buy|sell|sale)\b/i.test(type);
const SENT = /withdraw|\bsen[dt]\b|cash ?out/i;
const RECEIVED = /deposit|receiv|boost|reward|cash ?in\b/i;
// A row that moves Bitcoin and no dollars of the balance: in the currency BTC, or a Bitcoin movement that is no trade.
const movesCoin = (type, currency) => currency === 'BTC' || (/bitcoin|\bbtc\b/i.test(type) && !isTrade(type)
  && (SENT.test(type) || RECEIVED.test(type)));

// The quantity, price and fee of a row that moves Bitcoin. `sats` has no sign; null where none can be read.
function coinFacts(cell) {
  const inBtc = cell('Currency').toUpperCase() === 'BTC';
  const texts = [cell('Asset Amount'), ...(inBtc ? [cell('Net Amount'), cell('Amount')] : [])];
  const found = texts.map(text => parseSats(text.replace(/[()]/g, ''))).find(one => one.ok && one.sats !== 0);
  const price = parseAmount(cell('Asset Price'));
  const fee = parseAmount(cell('Fee'));
  return { sats: found ? Math.abs(found.sats) : null, ...(price > 0 && { priceCents: price }), ...(fee && { fee: Math.abs(fee) }) };
}

// Said in the memo, so that nothing of the trade is lost, the fee among it.
const coinWords = ({ sats, priceCents, fee }) => [formatSats(sats), priceCents && `at ${formatCents(priceCents)}`,
  fee && `fee ${formatCents(fee)}`].filter(Boolean).join(', ');

// A row that moves Bitcoin and no dollars: {reason}, or the row.
function coinRow(cell) {
  const status = cell('Status').toUpperCase();
  if (status !== 'COMPLETE') return { reason: `Nothing moved: its status is ${status || 'blank'}.` };
  const { sats, ...facts } = coinFacts(cell);
  if (sats === null) return { reason: 'This moves Bitcoin, but its quantity cannot be read.' };
  const type = cell('Transaction Type');
  const signed = String(cell('Asset Amount') || cell('Net Amount')).trim();
  const direction = SENT.test(type) ? -1 : RECEIVED.test(type) ? 1 : /^[-(]/.test(signed) ? -1 : 0;
  if (!direction) return { reason: 'This moves Bitcoin, but whether in or out cannot be told.' };
  const notes = cell('Notes');
  const payee = cell('Name of sender/receiver') || notes || type;
  const worth = cell('Currency').toUpperCase() === 'USD' ? parseAmount(cell('Net Amount')) : null;
  return {
    payee,
    memo: [notes !== payee && notes, coinWords({ sats, ...facts }), worth && `worth ${formatCents(Math.abs(worth))}`]
      .filter(Boolean).join(' · '),
    cents: 0, bitcoin: true, coinOnly: true, sats: direction * sats, ...facts,
  };
}

// What one of its rows is: {reason} to hold it, or what to lay over the row read from the chosen columns.
function paymentAppRow(cell, row) {
  const status = cell('Status').toUpperCase();
  if (status !== 'COMPLETE') return { reason: `Not money moved: its status is ${status || 'blank'}.` };
  const currency = cell('Currency').toUpperCase();
  if (currency !== 'USD') return { reason: `Not money in this account: the currency is ${currency || 'blank'}.` };
  if (row.cents === 0) return { reason: 'The amount is zero.' };
  const type = cell('Transaction Type');
  const notes = cell('Notes');
  const account = cell('Account');
  const payee = row.payee || notes || type;
  const elsewhere = account && !OWN_BALANCE.test(account) && !TO_OR_FROM_BANK.test(type) && { elsewhere: account };
  if (!isTrade(type)) return { payee, memo: notes === payee ? '' : notes, ...elsewhere };
  const { sats, ...facts } = coinFacts(cell);
  if (sats === null) return { reason: 'A Bitcoin buy or sell whose quantity cannot be read.' };
  // As the Bitcoin account sees it: money out buys, money in sells.
  return {
    payee,
    memo: [notes !== payee && notes, coinWords({ sats, ...facts })].filter(Boolean).join(' · '),
    ...elsewhere,
    bitcoin: true, sats: row.cents < 0 ? sats : -sats, ...facts,
  };
}

const INDICATORS = { debit: -1, dr: -1, db: -1, d: -1, dbit: -1, credit: 1, cr: 1, c: 1, crdt: 1 };

// The name of a column that says debit or credit for amounts written without a sign, where the rows as read would
// contradict it; else null. Such a column is told by its values, whatever it is called.
function contradicted(table, at, invert) {
  const amounts = table.rows.map(({ cells }) => parseAmount((cells[at] ?? '').trim()));
  if (amounts.some(cents => cents < 0)) return null;
  const found = table.header.findIndex((name, column) => {
    const said = table.rows.map(({ cells }) => (cells[column] ?? '').trim().toLowerCase());
    return column !== at && said.some(Boolean) && said.every(word => !word || Object.hasOwn(INDICATORS, word))
      && said.some((word, i) => word && amounts[i] && INDICATORS[word] !== (invert ? -1 : 1));
  });
  return found < 0 ? null : table.header[found];
}

// What the pair of money columns says on one line: {cents} or {reason}. A zero beside an amount is an unused column.
// `positive`: most values in the money out column are positive, so a negative there may be money coming back.
function pairAmount(out, into, positive) {
  if (!out && !into) return { reason: 'The amount is missing.' };
  let useOut = Boolean(out);
  if (out && into) {
    if (parseAmount(into) === 0) useOut = true;
    else if (parseAmount(out) === 0) useOut = false;
    else return { reason: 'Both the outflow and the inflow are filled.' };
  }
  const cents = parseAmount(useOut ? out : into);
  if (!useOut || !cents) return { cents };
  if (positive && cents < 0) {
    return { reason: 'This money out is negative, but most in the file are positive, so it may be money coming back.' };
  }
  return { cents: -Math.abs(cents) };
}

// A table from parseCsv and a profile -> {ok, rows, held}. CSV transaction IDs are given as `txId`.
// `invertSign` turns a single amount column around; outflow and inflow columns already have a direction.
export function mapRows(table, profile) {
  const single = Boolean(profile.amountCol);
  const pair = Boolean(profile.outflowCol && profile.inflowCol);
  if (!profile.dateCol || !profile.payeeCol) return fail('Choose the date and payee columns.');
  if (single === Boolean(profile.outflowCol || profile.inflowCol) || (!single && !pair)) {
    return fail('Choose either one amount column, or both an outflow and an inflow column.');
  }
  if (!DATE_FORMATS.includes(profile.dateFormat)) return fail('Choose how the dates are written.');
  const columns = {};
  for (const key of COLUMN_KEYS) {
    const name = profile[key];
    if (!name) continue;
    const matches = table.header.flatMap((cell, i) => (cell === name.trim() ? [i] : []));
    if (matches.length !== 1) return fail(`The file ${matches.length ? 'has more than one' : 'has no'} column "${name}".`);
    columns[key] = matches[0];
  }

  let positive = false;
  if (single) {
    const name = contradicted(table, columns.amountCol, profile.invertSign);
    if (name !== null) {
      return fail(`The amounts have no sign, and the column "${name}" says which rows are debits and which credits. `
        + 'If every row is the same kind, tick or clear Invert. A file with both kinds cannot be read from one amount '
        + 'column: export it with separate money out and money in columns.');
    }
  } else {
    const signs = table.rows.map(({ cells }) => Math.sign(parseAmount((cells[columns.outflowCol] ?? '').trim()) ?? 0));
    const [plus, minus] = [1, -1].map(sign => signs.filter(one => one === sign).length);
    positive = plus > minus;
  }

  const app = isPaymentApp(table.header);
  // The balance after each row, where a column of it was chosen. It is not part of a remembered layout.
  const balance = profile.balanceCol ? table.header.indexOf(profile.balanceCol) : -1;
  const rows = [];
  const held = [...table.held];
  for (const { line, cells } of table.rows) {
    const text = key => (key in columns ? (cells[columns[key]] ?? '').trim() : '');
    const hold = reason => held.push({ line, reason, cells });
    const date = parseDate(text('dateCol'), profile.dateFormat);
    if (!date) {
      hold('The date is missing or does not match the date format.');
      continue;
    }
    const txId = text('idCol');
    const cell = name => (cells[table.header.indexOf(name)] ?? '').trim();
    // Before the amount is read: a row in BTC has none in dollars.
    if (app && movesCoin(cell('Transaction Type'), cell('Currency').toUpperCase())) {
      const { reason, ...more } = coinRow(cell);
      if (reason) hold(reason);
      else rows.push({ line, date, ...more, ...(txId && { txId }) });
      continue;
    }
    let cents;
    if (single) {
      cents = parseAmount(text('amountCol'));
      if (cents !== null && profile.invertSign && cents) cents = -cents;
    } else {
      const found = pairAmount(text('outflowCol'), text('inflowCol'), positive);
      if (found.reason) {
        hold(found.reason);
        continue;
      }
      ({ cents } = found);
    }
    if (cents === null) {
      hold('The amount is missing or cannot be read.');
      continue;
    }
    const row = {
      line, date, payee: text('payeeCol'), memo: text('memoCol'), cents,
      ...(txId && { txId }),
      ...(text('categoryCol') && { bankCategory: text('categoryCol') }),
      ...(/\bpending\b/i.test(text('statusCol')) && { pending: true }),
      ...(balance >= 0 && { balanceCents: parseAmount((cells[balance] ?? '').trim()) }),
    };
    if (app) {
      const { reason, ...more } = paymentAppRow(cell, row);
      if (reason) {
        hold(reason);
        continue;
      }
      Object.assign(row, more);
    }
    rows.push(row);
  }
  held.sort((a, b) => a.line - b.line);
  // One ID on posted rows of different dates or amounts is no transaction ID (a cheque number, say): the whole column
  // is left out, and the rows are given IDs as where there is none.
  const seen = new Map();
  const ignoredIds = rows.some(({ txId, date, cents, pending, coinOnly }) => {
    if (!txId || pending || coinOnly) return false;
    const what = `${date} ${cents}`;
    if (!seen.has(txId)) seen.set(txId, what);
    return seen.get(txId) !== what;
  });
  if (ignoredIds) for (const row of rows) delete row.txId;
  return { ok: true, rows, held, ...(ignoredIds && { ignoredIds }) };
}

// Header names -> the profile keys that can be told from them. The date format comes from detectDateFormat.
export function suggestProfile(header) {
  const named = header.map(name => ({ name, list: words(name), key: words(name).join(' ') }));
  // A name that appears twice cannot be chosen.
  const usable = named.filter(one => one.name && named.filter(other => other.name === one.name).length === 1);
  const first = (...keys) => keys.map(key => usable.find(one => one.key === key)).find(Boolean)?.name;
  const profile = { invertSign: false };
  const set = (key, name) => { if (name) profile[key] = name; };
  if (isPaymentApp(header)) {
    return {
      ...profile, dateCol: 'Date', payeeCol: 'Name of sender/receiver', memoCol: 'Notes', amountCol: 'Net Amount',
      idCol: 'Transaction ID', statusCol: 'Status',
    };
  }

  set('dateCol', first('date', 'transaction date', 'trans date', 'posted date', 'posting date', 'post date', 'posted')
    ?? usable.find(one => one.list.includes('date'))?.name);
  set('payeeCol', first('payee', 'description', 'name', 'merchant', 'merchant name', 'transaction description',
    'original description', 'details'));
  const memo = first('memo', 'notes') ?? first('original description');
  if (memo !== profile.payeeCol) set('memoCol', memo);

  const debit = one => has(one.list, 'debit', 'debits', 'withdrawal', 'withdrawals', 'dr');
  const credit = one => has(one.list, 'credit', 'credits', 'deposit', 'deposits', 'cr');
  const notMoney = one => has(one.list, 'balance', 'bal', 'type', 'number', 'no', 'id', 'date', 'indicator', 'card');
  const side = wanted => usable.filter(one => wanted(one) && !(debit(one) && credit(one)) && !notMoney(one));
  const outflow = side(debit);
  const inflow = side(credit);
  // A column that says debit or credit leaves a plain amount column without a direction.
  const direction = named.some(one => debit(one) && credit(one));
  if (outflow.length === 1 && inflow.length === 1) {
    profile.outflowCol = outflow[0].name;
    profile.inflowCol = inflow[0].name;
  } else if (!direction && !outflow.length && !inflow.length) {
    set('amountCol', first('amount', 'transaction amount', 'amt')
      ?? usable.find(one => has(one.list, 'amount', 'amt') && !notMoney(one))?.name);
  }
  set('idCol', first('transaction number', 'transaction id', 'reference number', 'reference id'));
  set('statusCol', first('status', 'transaction status'));
  set('categoryCol', first('category', 'transaction category'));
  return profile;
}

// Bytes -> {ok, format: 'ofx', statements} or {ok, format: 'csv', ...the table of parseCsv}.
export function readBankFile(input) {
  const decoded = decodeBytes(input);
  if (!decoded.ok) return decoded;
  const ofx = /^\s*(?:OFXHEADER:|<\?xml|<\?OFX|<OFX[\s>])/.test(decoded.text);
  const read = ofx ? parseOfx(decoded.text) : parseCsv(decoded.text);
  return read.ok ? { ...read, format: ofx ? 'ofx' : 'csv' } : read;
}
