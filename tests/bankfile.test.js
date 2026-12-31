// Invented data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_BYTES, decodeBytes, parseAmount, parseDate, detectDateFormat, parseOfx, parseCsv, mapRows, suggestProfile,
  readBankFile,
} from '../app/js/bankfile.js';

const bytes = (...parts) => new Uint8Array(Buffer.concat(parts.map(part => Buffer.from(part))));

test('decoding: BOMs, Windows-1252, declared charset, binary and size', () => {
  assert.equal(decodeBytes(bytes([0xef, 0xbb, 0xbf], 'Café')).text, 'Café');
  assert.equal(decodeBytes(bytes([0xff, 0xfe], Buffer.from('Zoë,1', 'utf16le'))).text, 'Zoë,1');
  assert.equal(decodeBytes(bytes([0xfe, 0xff], Buffer.from('Zoë,1', 'utf16le').swap16())).text, 'Zoë,1');
  assert.equal(decodeBytes(bytes('Bo', [0x92], 's ', [0x80], '5 Caf', [0xe9])).text, 'Bo’s €5 Café');
  const header = 'OFXHEADER:100\nENCODING:USASCII\nCHARSET:1252\n\n';
  assert.ok(decodeBytes(bytes(header, [0xc3, 0xa9])).text.endsWith('Ã©'));
  assert.equal(decodeBytes(bytes('<?xml version="1.0" encoding="UTF-8"?>', [0xe9])).ok, false);
  assert.equal(decodeBytes(bytes('PK', [3, 4, 0, 0])).ok, false);
  assert.equal(decodeBytes(bytes([0x81])).ok, false);
  assert.match(decodeBytes(new Uint8Array(MAX_BYTES + 1)).reason, /20 MB/);
});

test('amounts', () => {
  const good = {
    '-$1,234.56': -123456, '$-5.00': -500, '(12.34)': -1234, '($1,000)': -100000, '12.34-': -1234, '+7': 700,
    '.5': 50, '12.3400': 1234, '\u22123.10': -310, '1,234': 123400, '-0.00': 0, '0.07': 7,
  };
  for (const [text, cents] of Object.entries(good)) assert.equal(parseAmount(text), cents, text);
  for (const text of ['', ' ', 'abc', '12,34', '1.234', '-(5.00)', '--5', '1,23.00', '5 CR', '1e3', '12..3', '9'.repeat(20)]) {
    assert.equal(parseAmount(text), null, text);
  }
  assert.equal(parseAmount('-12,34', { ofx: true }), -1234);
  assert.equal(parseAmount('-12.3400', { ofx: true }), -1234);
  assert.equal(parseAmount('1,000', { ofx: true }), null);
  assert.equal(parseAmount('1,234.56', { ofx: true }), null);
});

test('dates follow the chosen format and must be real', () => {
  assert.equal(parseDate('2028-02-29', 'YYYY-MM-DD'), '2028-02-29');
  assert.equal(parseDate('2027-02-29', 'YYYY-MM-DD'), null);
  assert.equal(parseDate('3/4/2026', 'MM/DD/YYYY'), '2026-03-04');
  assert.equal(parseDate('3.4.26', 'DD/MM/YY'), '2026-04-03');
  assert.equal(parseDate('13/04/2026', 'MM/DD/YYYY'), null);
  assert.equal(parseDate('03/04/26', 'MM/DD/YYYY'), null);
  assert.equal(parseDate('03/04/2026 11:05 PM', 'MM/DD/YYYY'), '2026-03-04');
});

test('date format detection does not guess day and month', () => {
  assert.equal(detectDateFormat(['2026-01-02', '']).format, 'YYYY-MM-DD');
  assert.equal(detectDateFormat(['01/02/2026', '01/13/2026']).format, 'MM/DD/YYYY');
  assert.equal(detectDateFormat(['13/01/2026']).format, 'DD/MM/YYYY');
  const open = detectDateFormat(['01/02/2026', '03/04/2026']);
  assert.equal(open.format, null);
  assert.deepEqual(open.candidates, ['MM/DD/YYYY', 'DD/MM/YYYY']);
  assert.equal(detectDateFormat(['13/01/2026', '01/13/2026']).format, null);
  assert.equal(detectDateFormat(['2026-01-02', '01/13/2026']).format, null);
  assert.equal(detectDateFormat(['soon']).format, null);
});

const SGML = `OFXHEADER:100
DATA:OFXSGML
VERSION:102
ENCODING:USASCII
CHARSET:1252

<OFX>
<SIGNONMSGSRSV1><SONRS><STATUS><CODE>0<SEVERITY>INFO</STATUS><DTSERVER>20260201</SONRS></SIGNONMSGSRSV1>
<BANKMSGSRSV1><STMTTRNRS><TRNUID>1
<STMTRS><CURDEF>USD
<BANKACCTFROM><BANKID>000111<ACCTID>ZZ-100<ACCTTYPE>CHECKING</BANKACCTFROM>
<BANKTRANLIST><DTSTART>20260101<DTEND>20260131
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260105235959.000[-12:XXX]<TRNAMT>-12.34<FITID>a1<NAME>Pat &amp; Lee &#38;lt; A & B<MEMO>
</STMTTRN>
<STMTTRN><TRNTYPE>XFER<DTPOSTED>20260106<TRNAMT>+40<FITID>a2<BANKACCTTO><BANKID>9<ACCTID>OTHER<ACCTTYPE>SAVINGS</BANKACCTTO><MEMO>Moved money</STMTTRN>
<STMTTRN><DTPOSTED>20260107<TRNAMT>-1<FITID>a3<PAYEE><NAME>Invented Gas<CITY>Nowhere</PAYEE></STMTTRN>
<STMTTRN><DTPOSTED>20260230<TRNAMT>-1<FITID>a4<NAME>Bad date</STMTTRN>
<STMTTRN><DTPOSTED>20260108<TRNAMT><FITID>a5<NAME>No amount</STMTTRN>
</BANKTRANLIST>
<BANKTRANLISTP><STMTTRNP><TRNAMT>-99<NAME>Pending thing</STMTTRNP></BANKTRANLISTP>
<LEDGERBAL><BALAMT>100.50<DTASOF>20260131</LEDGERBAL>
<AVAILBAL><BALAMT>1.00<DTASOF>20260101</AVAILBAL>
</STMTRS></STMTTRNRS></BANKMSGSRSV1>
<CREDITCARDMSGSRSV1><CCSTMTTRNRS><CCSTMTRS><CURDEF>USD<CCACCTFROM><ACCTID>CARD-7</CCACCTFROM>
<BANKTRANLIST><STMTTRN><DTPOSTED>20260110<TRNAMT>-5.00<NAME>Invented Cafe</STMTTRN></BANKTRANLIST>
</CCSTMTRS></CCSTMTTRNRS></CREDITCARDMSGSRSV1>
</OFX>
`;

test('a .qbo file is read by its content, as OFX', () => {
  const qbo = `OFXHEADER:100\r\nDATA:OFXSGML\r\nVERSION:102\r\nENCODING:USASCII\r\nCHARSET:1252\r\n\r\n`
    + '<OFX><SIGNONMSGSRSV1><SONRS><STATUS><CODE>0<SEVERITY>INFO</STATUS><DTSERVER>20260131<LANGUAGE>ENG'
    + '<FI><ORG>Invented Bank<FID>1</FI><INTU.BID>00000<INTU.USERID>invented</SONRS></SIGNONMSGSRSV1>'
    + '<BANKMSGSRSV1><STMTTRNRS><TRNUID>1<STMTRS><CURDEF>USD<BANKACCTFROM><BANKID>1<ACCTID>ZZ-1<ACCTTYPE>CHECKING</BANKACCTFROM>'
    + '<BANKTRANLIST><STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260105<TRNAMT>-12.34<FITID>Q1<NAME>Invented Shop</STMTTRN>'
    + '</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>';
  const read = readBankFile(bytes(qbo));
  assert.equal(read.ok, true, read.reason);
  assert.equal(read.format, 'ofx');
  assert.deepEqual(read.statements[0].rows,
    [{ index: 1, date: '2026-01-05', payee: 'Invented Shop', memo: '', cents: -1234, fitid: 'Q1' }]);
});

test('OFX SGML: bank and card statements', () => {
  const read = readBankFile(bytes(SGML));
  assert.equal(read.ok, true, read.reason);
  assert.equal(read.format, 'ofx');
  const [bank, card] = read.statements;
  assert.deepEqual(
    { ...bank, rows: undefined, held: undefined },
    { kind: 'bank', accountId: 'ZZ-100', accountType: 'CHECKING', currency: 'USD', balanceCents: 10050,
      balanceDate: '2026-01-31', endDate: '2026-01-31', rows: undefined, held: undefined },
  );
  assert.deepEqual(bank.rows, [
    { index: 1, date: '2026-01-05', payee: 'Pat & Lee &lt; A & B', memo: '', cents: -1234, fitid: 'a1' },
    { index: 2, date: '2026-01-06', payee: 'Moved money', memo: 'Moved money', cents: 4000, fitid: 'a2' },
    { index: 3, date: '2026-01-07', payee: 'Invented Gas', memo: '', cents: -100, fitid: 'a3' },
  ]);
  assert.deepEqual(bank.held.map(row => row.index), [4, 5]);
  assert.deepEqual([card.kind, card.accountId, card.balanceCents, card.rows.length], ['card', 'CARD-7', null, 1]);
  assert.equal('fitid' in card.rows[0], false);
});

test('OFX XML, CDATA and self-closed tags', () => {
  const read = parseOfx(`<?xml version="1.0" encoding="UTF-8"?><?OFX OFXHEADER="200" VERSION="220"?>
<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>USD</CURDEF><BANKACCTFROM><ACCTID>X1</ACCTID></BANKACCTFROM>
<BANKTRANLIST><STMTTRN><DTPOSTED>20260301</DTPOSTED><TRNAMT>-2,50</TRNAMT><NAME><![CDATA[A <b> &amp;]]></NAME><MEMO/></STMTTRN>
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`);
  assert.deepEqual(read.statements[0].rows, [{ index: 1, date: '2026-03-01', payee: 'A <b> &amp;', memo: '', cents: -250 }]);
});

test('OFX refusals: investment, cut off, empty, document type', () => {
  assert.match(parseOfx('<OFX><INVSTMTMSGSRSV1><INVSTMTRS></INVSTMTRS></INVSTMTMSGSRSV1></OFX>').reason, /Investment/);
  assert.match(parseOfx(SGML.slice(0, SGML.indexOf('<TRNAMT>-12.34') + 11)).reason, /cut off/);
  assert.match(parseOfx(SGML.replace('</STMTTRN>', '')).reason, /cut off/);
  assert.match(parseOfx('<OFX></OFX>').reason, /no bank or card/);
  assert.equal(parseOfx('<!DOCTYPE x><OFX></OFX>').ok, false);
});

const LAYOUT_A = `Date,Description,Original Description,Category,Amount,Status
2026-01-03,Invented Market,"INVENTED MARKET #1, TOWN",Food,-12.34,Posted
2026-01-04,Pay day,PAYROLL,Income,1500.00,Posted
2026-01-05,Coffee,COFFEE,Food,-3.00,Pending
`;

test('layout A', () => {
  const table = parseCsv(LAYOUT_A);
  const profile = suggestProfile(table.header);
  assert.deepEqual(profile, {
    invertSign: false, dateCol: 'Date', payeeCol: 'Description', memoCol: 'Original Description',
    amountCol: 'Amount', statusCol: 'Status', categoryCol: 'Category',
  });
  const format = detectDateFormat(table.rows.map(row => row.cells[0])).format;
  const read = mapRows(table, { ...profile, dateFormat: format });
  assert.deepEqual(read.held, []);
  assert.deepEqual(read.rows[0], {
    line: 2, date: '2026-01-03', payee: 'Invented Market', memo: 'INVENTED MARKET #1, TOWN', cents: -1234, bankCategory: 'Food',
  });
  assert.deepEqual(read.rows.map(row => [row.cents, row.pending]), [[-1234, undefined], [150000, undefined], [-300, true]]);
  assert.equal(mapRows(table, { ...profile, dateFormat: format, invertSign: true }).rows[0].cents, 1234);
});

const LAYOUT_B = `Account Name : Invented Checking
Account Number : 0000
Date Range : 01/01/2026-01/31/2026
Transaction Number,Date,Description,Memo,Amount Debit,Amount Credit,Balance,Check Number
"20260102[1]*-4.00*1**First",01/02/2026,"Point Of Sale","INVENTED "DINER" TOWN",-4.00,,96.00,,
"20260103[1]*25.00*2**Second",01/03/2026,"Deposit","",,25.00,121.00,,
"20260104[1]*-1.00*3**Third",01/04/2026,"Check","",1.00,,120.00,101,
`;

test('layout B: preamble, stray quotes, outflow and inflow', () => {
  const table = parseCsv(LAYOUT_B.replaceAll('\n', '\r\n'));
  assert.equal(table.ok, true, table.reason);
  assert.equal(table.headerLine, 4);
  const profile = suggestProfile(table.header);
  assert.deepEqual(profile, {
    invertSign: false, dateCol: 'Date', payeeCol: 'Description', memoCol: 'Memo',
    outflowCol: 'Amount Debit', inflowCol: 'Amount Credit', idCol: 'Transaction Number',
  });
  const detected = detectDateFormat(table.rows.map(row => row.cells[1]));
  assert.equal(detected.format, null);
  const read = mapRows(table, { ...profile, dateFormat: 'MM/DD/YYYY', invertSign: true });
  assert.deepEqual(read.held, []);
  assert.deepEqual(read.rows.map(row => row.cents), [-400, 2500, -100]);
  assert.equal(read.rows[0].memo, 'INVENTED "DINER" TOWN');
  assert.equal(read.rows[0].txId, '20260102[1]*-4.00*1**First');
  assert.equal(read.rows[2].line, 7);
});

test('every data line is either a row or held', () => {
  const text = `Date,Description,Debit,Credit
01/15/2026,Good,1.00,
01/16/2026,Both,1.00,2.00
01/17/2026,Neither,,
02/30/2026,Bad date,1.00,
01/18/2026,Bad amount,x,
01/19/2026,Short
01/20/2026,Long,1.00,,extra

"01/21/2026","Two
lines",,5.00
Total,,3.00,
`;
  const table = parseCsv(text);
  const read = mapRows(table, {
    dateCol: 'Date', payeeCol: 'Description', outflowCol: 'Debit', inflowCol: 'Credit', dateFormat: 'MM/DD/YYYY',
  });
  assert.deepEqual(read.rows.map(row => [row.line, row.cents]), [[2, -100], [10, 500]]);
  assert.deepEqual(read.held.map(row => row.line), [3, 4, 5, 6, 7, 8, 12]);
  assert.ok(read.held.every(row => row.reason));
});

test('delimiters and a trailing comma in the header', () => {
  for (const delim of [';', '\t', '|']) {
    const table = parseCsv(['Date', 'Description', 'Amount'].join(delim) + '\n'
      + ['2026-01-01', 'A, B', '-1.00'].join(delim) + '\n');
    assert.equal(table.delimiter, delim);
    assert.deepEqual(table.rows[0].cells, ['2026-01-01', 'A, B', '-1.00']);
  }
  assert.equal(parseCsv('Date,Description,Amount,\n2026-01-01,A,1.00\n').rows.length, 1);
});

test('refused files', () => {
  assert.equal(parseCsv('Date,Description,Amount\n2026-01-01,"never closed,1.00\n').ok, false);
  assert.equal(parseCsv('one,two\nthree,four\n').ok, false);
  assert.equal(parseCsv('').ok, false);
});

test('a line with two readings is held, not guessed', () => {
  // With the spare trailing field, both readings fit, and they put the amount in different columns.
  const text = LAYOUT_B.replace('"INVENTED "DINER" TOWN"', '"INVENTED "DINER" ,TOWN"');
  const table = parseCsv(text);
  assert.deepEqual(table.rows.map(row => row.line), [6, 7]);
  assert.deepEqual(table.held.map(row => row.line), [5]);
});

test('a row shifted into the spare fields is held', () => {
  const header = 'Transaction Number,Date,Description,Memo,Amount Debit,Amount Credit,Balance,Check Number\n';
  const normal = id => `"${id}",01/02/2026,"Shop","",4.00,,96.00,,\n`;
  for (const bad of ['"x",01/02/2026,"TV 32",BLACK","",4.00,,96.00,,\n', 'x,01/02/2026,Shop, Inc,,4.00,,96.00,,\n']) {
    const table = parseCsv(header + normal(1) + normal(2) + bad + normal(3));
    assert.deepEqual(table.rows.map(row => row.line), [2, 3, 5], bad);
    assert.deepEqual(table.held.map(row => row.line), [4], bad);
  }
  const pipe = parseCsv(header + normal(1) + 'x,01/02/2026,5" pipe,,4.00,,96.00,,\n');
  assert.deepEqual([pipe.rows.length, pipe.held.length, pipe.rows[1].cells[2]], [2, 0, '5" pipe']);
});

test('a status that mentions pending is pending', () => {
  const table = parseCsv('Date,Description,Amount,Status\n2026-01-01,A,-1.00,Transaction Pending\n');
  const read = mapRows(table, { ...suggestProfile(table.header), dateFormat: 'YYYY-MM-DD' });
  assert.equal(read.rows[0].pending, true);
});

test('profile errors are reported for the file', () => {
  const table = parseCsv('Date,Description,Amount,Amount\n2026-01-01,A,1.00,2.00\n');
  const profile = { dateCol: 'Date', payeeCol: 'Description', amountCol: 'Amount', dateFormat: 'YYYY-MM-DD' };
  assert.match(mapRows(table, profile).reason, /more than one/);
  assert.match(mapRows(table, { ...profile, amountCol: 'Value' }).reason, /no column/);
  assert.equal(mapRows(table, { ...profile, outflowCol: 'Description' }).ok, false);
  assert.equal(mapRows(table, { ...profile, dateFormat: undefined }).ok, false);
});

test('suggestions leave out what has no clear direction', () => {
  assert.equal(suggestProfile(['Date', 'Description', 'Amount', 'Debit/Credit']).amountCol, undefined);
  const lone = suggestProfile(['Date', 'Description', 'Debit', 'Balance', 'Check Number']);
  assert.deepEqual([lone.amountCol, lone.outflowCol, lone.idCol], [undefined, undefined, undefined]);
  assert.equal(suggestProfile(['Transaction Date', 'Payee', 'Credit Card Amount', 'Balance']).dateCol, 'Transaction Date');
});

test('an ID column that repeats on other dates or amounts is left out', () => {
  const profile = { dateCol: 'Date', payeeCol: 'Payee', amountCol: 'Amount', idCol: 'Number', dateFormat: 'YYYY-MM-DD' };
  const read = lines => mapRows(parseCsv(['Date,Payee,Amount,Number', ...lines].join('\n')), profile);
  for (const second of ['2026-02-02,B,-2.00,0', '2026-02-03,A,-1.00,0']) {
    const found = read(['2026-02-02,A,-1.00,0', second, '2026-02-04,C,-3.00,7']);
    assert.equal(found.ignoredIds, true);
    assert.deepEqual(found.rows.map(r => r.txId), [undefined, undefined, undefined]);
  }
  // The same date and amount may be one transaction listed twice: the import asks.
  const twice = read(['2026-02-02,A,-1.00,9', '2026-02-02,A,-1.00,9', '2026-02-03,B,-1.00,']);
  assert.equal(twice.ignoredIds, undefined);
  assert.deepEqual(twice.rows.map(r => r.txId), ['9', '9', undefined]);
});

test('a zero in the unused money column does not hold the row', () => {
  const table = parseCsv('Date,Description,Debit,Credit\n2026-01-01,A,12.00,0.00\n2026-01-02,B,0.00,500.00\n'
    + '2026-01-03,C,0.00,0.00\n2026-01-04,D,oops,0.00\n2026-01-05,E,5.00,6.00\n');
  const read = mapRows(table, {
    dateCol: 'Date', payeeCol: 'Description', outflowCol: 'Debit', inflowCol: 'Credit', dateFormat: 'YYYY-MM-DD',
  });
  assert.deepEqual(read.rows.map(row => [row.line, row.cents]), [[2, -1200], [3, 50000], [4, 0]]);
  assert.deepEqual(read.held.map(row => row.line), [5, 6]);
  assert.match(read.held[0].reason, /cannot be read/);
  assert.match(read.held[1].reason, /Both/);
});

test('a negative in a mostly positive money out column is held', () => {
  const profile = {
    dateCol: 'Date', payeeCol: 'Description', outflowCol: 'Debit', inflowCol: 'Credit', dateFormat: 'YYYY-MM-DD',
  };
  const read = lines => mapRows(parseCsv(['Date,Description,Debit,Credit', ...lines].join('\n')), profile);
  const mixed = read(['2026-01-01,A,12.00,', '2026-01-02,Back,-5.00,0.00', '2026-01-03,C,4.00,', '2026-01-04,B,,-3.00']);
  assert.deepEqual(mixed.rows.map(row => row.cents), [-1200, -400, -300]);
  assert.deepEqual(mixed.held.map(row => row.line), [3]);
  assert.match(mixed.held[0].reason, /negative/);
  for (const lines of [['-12.00', '5.00', '-4.00'], ['12.00', '-5.00'], ['-12.00', '-5.00']]) {
    const all = read(lines.map(out => `2026-01-01,A,${out},`));
    assert.deepEqual([all.held, all.rows.every(row => row.cents < 0)], [[], true], lines.join());
  }
});

test('unsigned amounts with a debit or credit column are refused, not read as money in', () => {
  const profile = { dateCol: 'Date', payeeCol: 'Description', amountCol: 'Amount', dateFormat: 'YYYY-MM-DD' };
  const read = (name, lines, more) => mapRows(
    parseCsv([`Date,Description,Amount,${name}`, ...lines].join('\n')), { ...profile, ...more });
  const both = ['2026-01-01,A,12.00,Debit', '2026-01-02,B,500.00,Credit'];
  for (const invertSign of [false, true]) {
    const refused = read('Credit Debit Indicator', both, { invertSign });
    assert.equal(refused.ok, false);
    assert.match(refused.reason, /Credit Debit Indicator/);
  }
  assert.equal(read('Type', ['2026-01-01,A,12.00,DR', '2026-01-02,B,5.00,cr']).ok, false);
  const debits = ['2026-01-01,A,12.00,Debit', '2026-01-02,B,5.00,'];
  assert.equal(read('Type', debits).ok, false);
  assert.deepEqual(read('Type', debits, { invertSign: true }).rows.map(row => row.cents), [-1200, -500]);
  assert.equal(read('Type', ['2026-01-01,A,12.00,Credit']).ok, true);
  assert.equal(read('Type', ['2026-01-01,A,-12.00,Debit', '2026-01-02,B,500.00,Credit']).ok, true);
  assert.equal(read('Type', ['2026-01-01,A,12.00,Debit card', '2026-01-02,B,5.00,Fee']).ok, true);
});

test('an OFX row is held only for a currency other than the statement’s', () => {
  const row = (id, currency) => `<STMTTRN><DTPOSTED>20260101<TRNAMT>-1.00<FITID>${id}<NAME>Shop ${id}${currency}</STMTTRN>`;
  const read = (curdef, ...list) => parseOfx(`<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS>${curdef}<BANKTRANLIST>${list.join('')}`
    + '</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>').statements[0];
  const usd = read('<CURDEF>USD', row(1, '<CURRENCY><CURRATE>1.0<CURSYM>usd</CURRENCY>'),
    row(2, '<CURRENCY><CURRATE>1.1<CURSYM>EUR</CURRENCY>'), row(3, '<CURRENCY><CURRATE>1.1</CURRENCY>'));
  assert.deepEqual([usd.rows.map(one => one.fitid), usd.held.map(one => one.index)], [['1'], [2, 3]]);
  const unsaid = read('', row(1, '<CURRENCY><CURSYM>USD</CURRENCY>'), row(2, '<CURRENCY></CURRENCY>'));
  assert.deepEqual([unsaid.rows.length, unsaid.held.length], [0, 2]);
});
