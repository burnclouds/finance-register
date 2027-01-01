// Invented bank files for the account-while-importing tests.

export const OFX = ({ type = 'SAVINGS', card = false, ledger = '1000.00', asOf = '20260228', end = '20260228', org = 'Example Bank', rows } = {}) => `<?xml version="1.0"?>
<OFX><SIGNONMSGSRSV1><SONRS><FI><ORG>${org}</ORG><FID>1</FID></FI></SONRS></SIGNONMSGSRSV1>
<${card ? 'CREDITCARDMSGSRSV1><CCSTMTTRNRS><CCSTMTRS' : 'BANKMSGSRSV1><STMTTRNRS><STMTRS'}><CURDEF>USD</CURDEF>
<${card ? 'CCACCTFROM' : 'BANKACCTFROM'}><ACCTID>000111222</ACCTID>${card ? '' : `<ACCTTYPE>${type}</ACCTTYPE>`}</${card ? 'CCACCTFROM' : 'BANKACCTFROM'}>
<BANKTRANLIST><DTSTART>20260101</DTSTART>${end ? `<DTEND>${end}</DTEND>` : ''}${rows ?? `
<STMTTRN><DTPOSTED>20260110</DTPOSTED><TRNAMT>-25.00</TRNAMT><FITID>a1</FITID><NAME>Invented Grocer</NAME></STMTTRN>
<STMTTRN><DTPOSTED>20260120</DTPOSTED><TRNAMT>125.00</TRNAMT><FITID>a2</FITID><NAME>Invented Pay</NAME></STMTTRN>`}</BANKTRANLIST>
${ledger === null ? '' : `<LEDGERBAL><BALAMT>${ledger}</BALAMT><DTASOF>${asOf}</DTASOF></LEDGERBAL>`}
</${card ? 'CCSTMTRS></CCSTMTTRNRS></CREDITCARDMSGSRSV1' : 'STMTRS></STMTTRNRS></BANKMSGSRSV1'}></OFX>`;

export const HEADER = 'Date,Transaction ID,Transaction Type,Currency,Amount,Fee,Net Amount,Asset Type,Asset Price,Asset Amount,Status,Notes,Name of sender/receiver,Account';
const line = (date, id, type, net, { currency = 'USD', status = 'COMPLETE', notes = '', who = '', account = 'Your Cash', btc = '' } = {}) => [
  `${date} 14:22:01 EST`, id, type, currency, `"${net}"`, '$0', `"${net}"`, btc && 'BTC', btc && '"$100,000.00"', btc, status, notes, who, account].join(',');
export const APP_CSV = [HEADER,
  line('2026-01-05', 'p1', 'Deposits', '$1,500.00', { account: 'Invented Credit Union Checking' }),
  line('2026-01-06', 'p2', 'Payment App Pay Payment', '-$12.50', { who: 'Invented Diner' }),
  line('2026-01-07', 'p3', 'P2P', '-$20.00', { notes: 'lunch share', who: 'Invented Friend' }),
  line('2026-01-08', 'p4', 'P2P', '-$3.00', { notes: 'parking' }),
  line('2026-01-09', 'p5', 'Bitcoin Buy', '-$1,000.00', { btc: '0.01000000' }),
  line('2026-01-10', 'p6', 'Bitcoin Sell', '$200.00', { btc: '0.00200000' }),
  line('2026-01-11', 'p7', 'P2P', '-$4.00', { status: 'DECLINED', who: 'Invented Nope' }),
  line('2026-01-12', 'p8', 'P2P', '$0.00', { who: 'Invented Zero' }),
  line('2026-01-13', 'p9', 'P2P', '-$5.00', { currency: 'EUR', who: 'Invented Abroad' }),
  line('2026-01-14', 'p10', 'Payment App Pay Payment', '-$9.00', { who: 'Invented Shop', account: 'Visa Debit 0000' }),
  line('2026-01-15', 'p11', 'Card Charge', '-$1.00', { account: 'Cash Balance' }),
].join('\n');
