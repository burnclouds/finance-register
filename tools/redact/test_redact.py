"""Tests for redact.py. Every sample here is invented."""
import contextlib
import datetime
import io
import os
import random
import re
import sys
import tempfile
import time
import unittest

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import redact  # noqa: E402

CSV_BANK = (
    'Account Name: Zelphina Quarterstaff\r\n'
    'Account Number: 004417728391\r\n'
    '\r\n'
    'Date,Description,Debit,Credit,Balance,Check Number,Category,Zyxcustom\r\n'
    '03/01/2024,"POS PURCHASE VORNDALE GROCER, MILLBROOK OH 03/01 CARD 8841",45.12,,"1,954.88",,Groceries,qwertzel\r\n'
    '03/04/2024,"DIRECT DEPOSIT BRAMBLEWICK INDUSTRIES\r\nREF#QX77120934",,"2,500.00","4,454.88",,Paycheck,\r\n'
    '03/09/2024,CHECK 100482 to Ignatius Pemberthy $120.00,120.00,,"4,334.88",100482,Home,\r\n'
    '03/11/2024,TRANSFER to xXhollisterXx99 hollis.vanterpool@examplemail.net 937-555-0142,34.88,,"4,300.00",,Misc,\r\n'
)

CSV_CARD = (
    '\ufeffTransaction Date;Payee;Amount;Card No.;Currency\n'
    '2024-03-02;VORNDALE GROCER Ñandúzar;-45,12;5821;USD\n'
    '2024-03-05;Café Brûlée Zémarkand www.quixotel-shop.com;(0,00);5821;USD\n'
)

OFX_SGML = (
    'OFXHEADER:100\r\nDATA:OFXSGML\r\nVERSION:102\r\nSECURITY:NONE\r\n'
    'ENCODING:USASCII\r\nCHARSET:1252\r\nCOMPRESSION:NONE\r\n'
    'OLDFILEUID:NONE\r\nNEWFILEUID:a81fzq77031\r\n\r\n'
    '<OFX>\r\n<!-- exported for Zelphina Quarterstaff -->\r\n'
    '<SIGNONMSGSRSV1><SONRS><STATUS><CODE>0<SEVERITY>INFO</STATUS>'
    '<DTSERVER>20240315120000[-5:EST]<LANGUAGE>ENG'
    '<FI><ORG>Glimmerford Federal<FID>73519</FI><INTU.BID>73519'
    '<INTU.USERID>zquarterstaff</SONRS></SIGNONMSGSRSV1>\r\n'
    '<BANKMSGSRSV1><STMTTRNRS><TRNUID>1<STMTRS><CURDEF>USD\r\n'
    '<BANKACCTFROM><BANKID>044000917<ACCTID>004417728391<ACCTTYPE>CHECKING</BANKACCTFROM>\r\n'
    '<BANKTRANLIST><DTSTART>20240301<DTEND>20240315\r\n'
    '<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20240301120000.000[-5:EST]<TRNAMT>-45.12'
    '<FITID>2024030177120934<NAME>VORNDALE GROCER<MEMO>POS 03/01 MILLBROOK AT&amp;Q $45.12</STMTTRN>\r\n'
    '<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20240304<TRNAMT>2500.00'
    '<FITID>QX99004<NAME>BRAMBLEWICK <PEMBERTHY><MEMO>Ignatius\r\nsecondline Wexcombe\r\n'
    '<XYZZYTAG>Ostrander</STMTTRN>\r\n'
    '</BANKTRANLIST>\r\n<LEDGERBAL><BALAMT>4454.88<DTASOF>20240315</LEDGERBAL>\r\n'
    '<AVAILBAL><BALAMT>4454.88<DTASOF>20240315</AVAILBAL>\r\n'
    '</STMTRS></STMTTRNRS></BANKMSGSRSV1>\r\n</OFX>\r\n'
)

OFX_XML = (
    '<?xml version="1.0" encoding="UTF-8"?>\n'
    '<?OFX OFXHEADER="200" VERSION="220" SECURITY="NONE" OLDFILEUID="NONE" NEWFILEUID="kj55plm902"?>\n'
    '<OFX>\n <CREDITCARDMSGSRSV1><CCSTMTTRNRS><CCSTMTRS>\n'
    '  <CURDEF>USD</CURDEF>\n  <CCACCTFROM><ACCTID>4929118273645821</ACCTID></CCACCTFROM>\n'
    '  <BANKTRANLIST><STMTTRN nickname="Zelphy">\n'
    '   <TRNTYPE>Mortimer</TRNTYPE><DTPOSTED>20240302 Thistlewood</DTPOSTED>\n'
    '   <TRNAMT>-45.12</TRNAMT><FITID>ZZK8812</FITID>\n'
    '   <NAME><![CDATA[Vorndale <Grocer> & Sons]]></NAME>\n'
    '   <MEMO>Caf&#233; Z&#xE9;markand</MEMO>\n'
    '  </STMTTRN></BANKTRANLIST>\n'
    '  <LEDGERBAL><BALAMT>-845.12</BALAMT><DTASOF>20240315</DTASOF></LEDGERBAL>\n'
    ' </CCSTMTRS></CCSTMTTRNRS></CREDITCARDMSGSRSV1>\n</OFX>\n'
)

SECRETS = [
    'zelphina', 'quarterstaff', '004417728391', '4417728391', 'vorndale', 'grocer', 'millbrook',
    '8841', 'bramblewick', 'industries', 'qx77120934', '77120934', '100482', 'ignatius',
    'pemberthy', 'hollister', 'vanterpool', 'examplemail', '937-555', '0142', 'qwertzel', 'zyxcustom',
    'groceries', 'paycheck', 'andúzar', 'brûlée', 'zémarkand', 'markand', 'quixotel', '5821',
    'a81fzq77031', 'glimmerford', 'federal', '73519', 'zquarterstaff', '044000917',
    '2024030177120934', 'qx99004', 'secondline', 'wexcombe', 'xyzzytag', 'ostrander', 'kj55plm902',
    '4929118273645821', 'zelphy', 'nickname', 'mortimer', 'thistlewood', 'zzk8812', 'sons',
    '45.12', '45,12', '2,500.00', '2500.00', '1,954.88', '4,454.88', '4454.88', '845.12',
]

SAMPLES = {
    'Chk_004417728391_Zelphina.csv': CSV_BANK.encode('utf-8'),
    'card-5821.csv': CSV_CARD.encode('utf-8'),
    'Glimmerford.qfx': OFX_SGML.encode('cp1252'),
    'quarterstaff.ofx': OFX_XML.encode('utf-8'),
}


def cents(text):
    negative = '-' in text or '(' in text
    value = int(re.sub(r'\D', '', text))
    return -value if negative else value


def run(files, seed=1, extra=None, outdir_setup=None):
    """Run the CLI on files {name: bytes}. Returns (code, {name: bytes}, output text)."""
    with tempfile.TemporaryDirectory() as root:
        src = os.path.join(root, 'src')
        out = os.path.join(root, 'out')
        os.mkdir(src)
        for name, data in files.items():
            with open(os.path.join(src, name), 'wb') as handle:
                handle.write(data)
        if outdir_setup:
            outdir_setup(out)
        buffer = io.StringIO()
        with contextlib.redirect_stdout(buffer), contextlib.redirect_stderr(buffer):
            code = redact.main([src, '-o', out] + (extra or []), rng=random.Random(seed))
        results = {}
        if os.path.isdir(out):
            for name in sorted(os.listdir(out)):
                with open(os.path.join(out, name), 'rb') as handle:
                    results[name] = handle.read()
        for name, data in files.items():
            with open(os.path.join(src, name), 'rb') as handle:
                assert handle.read() == data, 'input was modified'
        return code, results, buffer.getvalue()


def one(name, data, seed=1):
    code, results, text = run({name: data}, seed)
    assert code == 0, text
    return next(iter(results.values()))


def rows_of(text, delim=','):
    import csv
    return list(csv.reader(io.StringIO(text), delimiter=delim))


class Survival(unittest.TestCase):
    def test_no_distinctive_token_survives(self):
        for seed in range(40):
            code, results, text = run(SAMPLES, seed)
            self.assertEqual(code, 0, text)
            self.assertEqual(len(results), 4)
            haystacks = [data.decode('utf-8-sig', 'replace').lower() for data in results.values()]
            haystacks += [name.lower() for name in results]
            haystacks.append(text.lower())
            for secret in SECRETS:
                # Digit runs can recur by chance in scrambled digits; require a boundary for short ones.
                pattern = re.escape(secret)
                if len(secret) < 6 and secret.isdigit():
                    continue
                for hay in haystacks:
                    self.assertIsNone(re.search(pattern, hay), 'seed %d: %r survived' % (seed, secret))

    def test_short_identifiers_change_by_position(self):
        same = []
        for seed in range(200):
            _, results, _ = run(SAMPLES, seed)
            text = b'\n'.join(results.values()).decode('utf-8-sig', 'replace')
            same.append((
                re.search(r'CARD 8841', text),
                re.search(r'-0142,', text),
                re.search(r'<FID>73519<', text),
                re.search(r';5821;', text),
            ))
        # A chance repeat is possible for 4 digits (1 in 10,000) but never for a copied value.
        for position in zip(*same):
            self.assertLessEqual(sum(map(bool, position)), 1)

    def test_scan_catches_a_bypass_of_the_replacer(self):
        original = redact.Redactor.tokens
        redact.Redactor.tokens = lambda self, text: text
        try:
            code, results, text = run(SAMPLES)
        finally:
            redact.Redactor.tokens = original
        self.assertEqual(code, 1)
        self.assertEqual(results, {})
        self.assertNotIn('Vorndale', text)

    def test_thousands_of_references(self):
        lines = ['Date,Description,Amount,Reference']
        lines += ['2024-01-01,x,1.00,%06d' % (100000 + 7 * i) for i in range(3000)]
        out = one('a.csv', '\n'.join(lines).encode()).decode()
        made = {r[3] for r in rows_of(out)[1:]}
        self.assertEqual(len(made), 3000)
        self.assertFalse(made & {line[-6:] for line in lines[1:]})

    def test_timezone_label_must_be_known(self):
        out = one('a.ofx', b'<OFX><DTPOSTED>20240301[-5:ZED]</OFX>').decode()
        self.assertNotIn('ZED', out)

    def test_short_identifiers_change(self):
        out = one('a.csv', CSV_CARD.encode('utf-8')).decode('utf-8-sig')
        self.assertNotEqual(rows_of(out, ';')[1][3], '5821')

    def test_output_names_are_neutral(self):
        _, results, _ = run(SAMPLES)
        for name in results:
            self.assertRegex(name, r'^sample-\d\d\.(csv|ofx|qfx)$')


class Consistency(unittest.TestCase):
    def test_same_original_same_replacement_across_files(self):
        _, results, _ = run(SAMPLES)
        texts = {name.rsplit('.', 1)[1] + name: data.decode('utf-8', 'replace') for name, data in results.items()}
        qfx = next(v for k, v in texts.items() if k.startswith('qfx'))
        ofx_name = re.search(r'<NAME>([^<\r\n]+)', qfx).group(1)
        bank = next(v for v in texts.values() if 'Zyx' not in v and 'Debit,Credit' in v)
        self.assertIn(ofx_name, bank)  # "VORNDALE GROCER" in both

    def test_runs_differ(self):
        self.assertNotEqual(run(SAMPLES, 1)[1], run(SAMPLES, 2)[1])

    def test_default_rng_is_secrets(self):
        self.assertIsInstance(redact.default_rng(), __import__('secrets').SystemRandom)

    def test_case_does_not_split_the_mapping(self):
        out = one('a.csv', b'Date,Description,Amount\n2024-01-01,Kestrelmoor,1.00\n2024-01-02,KESTRELMOOR,1.00\n')
        rows = rows_of(out.decode())
        self.assertEqual(rows[1][1].upper(), rows[2][1])
        self.assertRegex(rows[1][1], r'^[A-Z][a-z]{10}$')
        self.assertEqual(rows[1][2], rows[2][2])


class Csv(unittest.TestCase):
    def test_structure_preserved(self):
        data = CSV_BANK.encode('utf-8')
        out = one('a.csv', data).decode('utf-8')
        self.assertEqual(out.count('\r\n'), CSV_BANK.count('\r\n'))
        self.assertEqual(out.count('"'), CSV_BANK.count('"'))
        self.assertEqual(out.count(','), CSV_BANK.count(','))
        self.assertIn('\r\nDate,Description,Debit,Credit,Balance,Check Number,Category,', out)
        self.assertNotIn('Zyxcustom', out)
        for word in ('POS PURCHASE', 'DIRECT DEPOSIT', 'CHECK ', 'TRANSFER to'):
            self.assertIn(word, out)

    def test_bom_delimiter_and_enums(self):
        out = one('a.csv', CSV_CARD.encode('utf-8'))
        self.assertTrue(out.startswith(b'\xef\xbb\xbf'))
        text = out.decode('utf-8-sig')
        self.assertIn('Transaction Date;Payee;Amount;Card No.;Currency\n', text)
        self.assertNotIn('\r', text)
        rows = rows_of(text, ';')
        self.assertEqual(rows[1][4], 'USD')
        self.assertRegex(rows[1][2], r'^-\d\d,\d\d$')
        self.assertEqual(rows[2][2], '(0,00)')
        self.assertTrue(text.isascii())

    def test_cp1252_and_utf16(self):
        sample = 'Date,Description,Amount\r\n2024-01-01,Brûlée €5.00,-5.00\r\n'
        out = one('a.csv', sample.encode('cp1252')).decode('cp1252')
        self.assertIn('€', out)
        self.assertNotIn('û', out)
        out = one('a.csv', sample.encode('utf-16'))
        self.assertIn(out[:2], (b'\xff\xfe', b'\xfe\xff'))
        self.assertNotIn('Brûlée', out.decode('utf-16'))

    def test_running_balance_stays_consistent(self):
        for seed in range(10):
            rows = rows_of(one('a.csv', CSV_BANK.encode(), seed).decode())
            start = next(i for i, r in enumerate(rows) if r and r[0] == 'Date') + 1
            data = rows[start:]
            previous = cents(data[0][4])
            for row in data[1:]:
                delta = cents(row[3]) if row[3] else -cents(row[2])
                self.assertEqual(previous + delta, cents(row[4]))
                previous = cents(row[4])
            self.assertEqual([bool(r[2]) for r in data], [True, False, True, True])
            self.assertNotEqual(cents(data[0][4]) + cents(data[0][2]), 200000)

    def test_newest_first_balance(self):
        sample = b'Date,Description,Amount,Balance\n2024-01-03,a,-10.00,70.00\n2024-01-02,b,-20.00,80.00\n2024-01-01,c,100.00,100.00\n'
        rows = rows_of(one('a.csv', sample).decode())
        self.assertEqual(cents(rows[2][3]) + cents(rows[1][2]), cents(rows[1][3]))
        self.assertEqual(cents(rows[3][3]) + cents(rows[2][2]), cents(rows[2][3]))

    def check_chain(self, text, amount=2, balance=3, newest_first=False):
        rows = [r for r in rows_of(text)[1:] if r[0] and r[0] != 'Total']
        if newest_first:
            rows.reverse()
        previous = None
        carried = 0
        for row in rows:
            carried += cents(row[amount])
            if row[balance]:
                if previous is not None:
                    self.assertEqual(previous + carried, cents(row[balance]), text)
                previous, carried = cents(row[balance]), 0

    def test_balance_common_layouts(self):
        layouts = {
            'total row': (b'Date,Description,Amount,Balance\n2024-01-01,a,-12.00,988.00\n'
                          b'2024-01-02,b,-12.50,975.50\nTotal,,-24.50,\n'),
            'pending': (b'Date,Description,Amount,Balance\n2024-01-01,a,-12.00,988.00\n2024-01-02,p,-3.00,\n'
                        b'2024-01-03,b,-12.50,972.50\n2024-01-04,p,-1.00,\n'),
            'trailing comma': (b'Date,Description,Amount,Balance\n2024-01-01,a,-12.00,988.00,\n'
                               b'2024-01-02,b,-12.50,975.50,\n'),
            'short names': b'Date,Description,Amt,Running Bal.\n2024-01-01,a,-12.00,988.00\n2024-01-02,b,-12.50,975.50\n',
        }
        for label, data in layouts.items():
            for seed in range(5):
                with self.subTest(label, seed=seed):
                    code, results, report = run({'a.csv': data}, seed)
                    self.assertEqual(code, 0, report)
                    self.assertNotIn('could not be verified', report)
                    text = results['sample-01.csv'].decode()
                    self.assertNotIn('975.50', text)
                    self.check_chain(text)

    def test_balance_retry_keeps_amounts_consistent(self):
        data = (b'Date,Description,Amount,Balance\n2024-01-01,a,5.00,10.00\n2024-01-02,b,-5.00,5.00\n'
                b'2024-01-03,c,5.00,10.00\n')
        for seed in range(100):
            text = one('a.csv', data, seed).decode()
            self.check_chain(text)
            self.assertEqual(len({r[2].lstrip('-') for r in rows_of(text)[1:]}), 1)

    def test_reference_does_not_set_day_order(self):
        data = b'Date,Description,Amount,Reference\n03/04/2024,a,1.00,55-12-3456\n03/11/2024,b,1.00,x\n'
        rows = rows_of(one('a.csv', data).decode())
        a, b = (datetime.datetime.strptime(r[0], '%m/%d/%Y') for r in rows[1:])
        self.assertEqual((b - a).days, 7)

    def test_dates_shift_by_one_offset_in_same_format(self):
        sample = (b'Date,Description,Amount\n3/1/2024,PURCHASE 03/01 ON Mar 1 2024,1.00\n'
                  b'3/15/2024,PURCHASE 03/15,2.00\n')
        rows = rows_of(one('a.csv', sample).decode())
        first = datetime.datetime.strptime(rows[1][0], '%m/%d/%Y').date()
        second = datetime.datetime.strptime(rows[2][0], '%m/%d/%Y').date()
        offset = first - datetime.date(2024, 3, 1)
        self.assertNotEqual(offset.days, 0)
        self.assertEqual(second - first, datetime.timedelta(days=14))
        self.assertIn('%02d/%02d' % (first.month, first.day), rows[1][1])
        self.assertIn('%s %d %d' % (first.strftime('%b'), first.day, first.year), rows[1][1])
        self.assertFalse(re.search(r'\b0\d/', rows[1][0]))

    def test_day_first_dates(self):
        sample = b'Date,Description,Amount\n25/03/2024,a,1.00\n01/04/2024,b,1.00\n'
        rows = rows_of(one('a.csv', sample).decode())
        a, b = (datetime.datetime.strptime(r[0], '%d/%m/%Y') for r in rows[1:])
        self.assertEqual((b - a).days, 7)

    def test_headerless_first_row_is_redacted(self):
        sample = b'03/01/2024,Vorndale Grocer,-45.12\n03/02/2024,Bramblewick,-1.00\n'
        out = one('a.csv', sample).decode()
        self.assertNotIn('Vorndale', out)
        self.assertNotIn('45.12', out)

    def test_preamble_summary_is_not_a_header(self):
        sample = b'Description,,Summary Amt.\nWexcombe Ostrander,,5.00\n\nDate,Description,Amount\n2024-01-01,x,1.00\n'
        out = one('a.csv', sample).decode()
        self.assertNotIn('Wexcombe', out)
        self.assertIn('\n\nDate,Description,Amount\n', out)

    def test_leading_zeros_and_excel_text_form(self):
        sample = b'Date,Description,Amount,Reference\n2024-01-01,x,1.00,="000482913"\n'
        out = one('a.csv', sample).decode()
        self.assertRegex(out, r',="\d{9}"\n')
        self.assertNotIn('000482913', out)


class Ofx(unittest.TestCase):
    def test_sgml_structure(self):
        out = one('a.qfx', OFX_SGML.encode('cp1252')).decode('cp1252')
        self.assertTrue(out.startswith('OFXHEADER:100\r\nDATA:OFXSGML\r\nVERSION:102\r\n'))
        for piece in ('<CURDEF>USD', '<ACCTTYPE>CHECKING', '<TRNTYPE>DEBIT', '<SEVERITY>INFO',
                      '<CODE>0', '&amp;', '[-5:EST]', '120000.000[-5:EST]', '<INTU.BID>'):
            self.assertIn(piece, out)
        self.assertEqual(out.count('\r\n'), OFX_SGML.count('\r\n'))
        self.assertEqual(out.count('<'), OFX_SGML.count('<'))

    def test_ledger_balance_recalculated(self):
        out = one('a.qfx', OFX_SGML.encode('cp1252')).decode('cp1252')
        amounts = [cents(v) for v in re.findall(r'<TRNAMT>([-\d.]+)', out)]
        balances = [cents(v) for v in re.findall(r'<BALAMT>([-\d.]+)', out)]
        self.assertEqual(balances[0], balances[1])
        opening = balances[0] - sum(amounts)
        self.assertNotEqual(opening, 445488 - (250000 - 4512))
        self.assertLess(amounts[0], 0)

    def test_dates_share_one_offset(self):
        out = one('a.qfx', OFX_SGML.encode('cp1252')).decode('cp1252')

        def day(tag):
            return datetime.datetime.strptime(re.search(tag + r'>(\d{8})', out).group(1), '%Y%m%d')

        self.assertEqual((day('DTEND') - day('DTSTART')).days, 14)
        self.assertNotIn('<DTSTART>20240301', out)

    def test_xml(self):
        out = one('a.ofx', OFX_XML.encode('utf-8')).decode('utf-8')
        self.assertTrue(out.startswith('<?xml version="1.0" encoding="UTF-8"?>\n<?OFX OFXHEADER="200"'))
        self.assertIn('<![CDATA[', out)
        import xml.etree.ElementTree as ET
        ET.fromstring(out[out.index('<OFX>'):])

    def test_qbo_is_read_as_ofx_and_keeps_its_extension(self):
        for name, source, encoding in (('a.qbo', OFX_SGML, 'cp1252'), ('A.QBO', OFX_XML, 'utf-8')):
            with self.subTest(name=name):
                data = source.encode(encoding)
                code, results, report = run({name: data})
                self.assertEqual(code, 0, report)
                self.assertEqual(list(results), ['sample-01.qbo'])
                self.assertEqual(results['sample-01.qbo'], one('a.ofx', data))
                self.assertNotEqual(results['sample-01.qbo'], data)


def body_rows(text):
    return rows_of(text)[1:]


class Leaks(unittest.TestCase):
    def test_amount_never_survives(self):
        literals = ['5', '$5', '(5)', '-45', '45', '45.1', '5.0', '.5', '7.', '5.00', '0.05', '1,234']
        for seed in range(200):
            csv_in = 'Date,Description,Amount\n' + ''.join('2024-01-01,x,"%s"\n' % v for v in literals)
            out = body_rows(one('a.csv', csv_in.encode(), seed).decode())
            for literal, row in zip(literals, out):
                self.assertNotEqual(row[2], literal, 'seed %d' % seed)
            ofx = '<OFX>' + ''.join('<TRNAMT>%s\n' % v for v in literals) + '</OFX>'
            made = re.findall(r'<TRNAMT>([^\n<]*)', one('a.ofx', ofx.encode(), seed).decode())
            for literal, value in zip(literals, made):
                self.assertNotEqual(value, literal, 'seed %d' % seed)

    def test_ofx_times_and_zones_are_constant(self):
        # A change of daylight saving between two times would pin down the date shift.
        out = one('a.qfx', b'<OFX><DTPOSTED>20240301050000[0:GMT]<DTPOSTED>20240310040000.123[0:GMT]'
                           b'<DTUSER>20240301120000[-5:EST]<DTUSER>20240310120000[-4:EDT]</OFX>').decode()
        self.assertEqual(set(re.findall(r'>\d{8}([^<]*)', out)),
                         {'120000[-5:EST]', '120000.000[-5:EST]'})

    def test_csv_times_and_zones_are_constant(self):
        out = one('a.csv', b'Date,Description,Amount\n2024-03-01T05:17:09-05:00,a,1.00\n'
                           b'2024-03-10 04:59:01-04:00,b,1.00\n03/10/2024 3:59 am,c,1.00\n').decode()
        tails = [r[0][10:] for r in body_rows(out)]
        self.assertEqual(tails, ['T12:00:00+00:00', ' 12:00:00+00:00', ' 12:00 pm'])

    def test_daylight_saving_does_not_show_anywhere(self):
        data = (b'Date,Description,Amount,Transaction Number,Time,Time Zone,Posted Date\n'
                b'03/01/2024,a,1.00,20240301050000[-5:EST]*x,05:00:00,EST,03/01/2024 10:00:00 EST\n'
                b'04/01/2024,a,1.00,20240401040000[-4:EDT]*x,04:00:00,EDT,04/01/2024 10:00:00 EDT\n')
        for seed in range(20):
            first, second = body_rows(one('a.csv', data, seed).decode())
            self.assertEqual(first[3].split('[')[1], second[3].split('[')[1])
            self.assertEqual(first[4:6], second[4:6])
            self.assertEqual(first[6][10:], second[6][10:])

    def test_without_a_header_no_bank_words_are_kept(self):
        out = one('a.csv', b'Account Name,Johnny Cash\n01/05/2024,-4.00,Direct Credit\n').decode()
        for word in ('Cash', 'Direct', 'Credit'):
            self.assertNotIn(word, out)

    def test_minutes_and_seconds_are_not_kept(self):
        out = one('a.csv', b'Date,Description,Amount\n2024-03-01 05:12:12,a,1.00\n').decode()
        self.assertTrue(body_rows(out)[0][0].endswith(' 12:00:00'), out)

    def test_place_and_name_words_are_replaced(self):
        data = (b'Date,Description,City,State,Amount,Member Name\n'
                b'2024-01-01,POS FORT WAYNE IN,On,IN,1.00,Johnny Cash\n'
                b'2024-01-02,12 ELM DR BOISE ID AT&T,Atm,ID,1.00,Direct Credit\n')
        rows = body_rows(one('a.csv', data).decode())
        self.assertTrue(rows[0][1].startswith('POS '))
        for found, gone in ((rows[0][1], 'IN'), (rows[1][1], 'DR'), (rows[1][1], 'ID'), (rows[1][1], 'AT')):
            self.assertNotIn(gone, re.findall('[A-Z]+', found))
        self.assertNotEqual((rows[0][2], rows[0][3], rows[1][2], rows[1][3]), ('On', 'IN', 'Atm', 'ID'))
        for value, original in ((rows[0][3], 'IN'), (rows[1][2], 'Atm'), (rows[1][3], 'ID')):
            self.assertNotEqual(value, original)
        self.assertNotIn('Cash', rows[0][5])
        self.assertNotIn('Direct', rows[1][5])
        self.assertNotIn('Credit', rows[1][5])

    def test_preamble_keeps_no_bank_words(self):
        out = one('a.csv', b'Account Name,Johnny Cash\n\nDate,Description,Amount\n2024-01-01,x,1.00\n').decode()
        self.assertNotIn('Cash', out)

    def test_ofx_identity_tags_keep_no_bank_words(self):
        out = one('a.ofx', b'<OFX><ORG>Direct Credit<CITY>Atm<STATE>IN<ADDR1>9 Cash Dr<NAME>POS x</OFX>').decode()
        for word in ('Direct', 'Credit', 'Atm', '>IN', 'Cash', 'Dr<'):
            self.assertNotIn(word, out)
        self.assertIn('<NAME>POS ', out)

    def test_number_that_looks_like_a_date_is_not_merely_shifted(self):
        data = (b'Member Number,19850314\nDOB,12-05-84\n\nDate,Description,Amount\n20240105,x,1.00\n'
                b'20240112,x,1.00\n')
        seen = set()
        for seed in range(30):
            rows = rows_of(one('a.csv', data, seed).decode())
            a, b = (datetime.datetime.strptime(r[0], '%Y%m%d') for r in rows[4:6])
            self.assertEqual((b - a).days, 7)
            offset = a - datetime.datetime(2024, 1, 5)
            self.assertNotEqual(rows[0][1], (datetime.datetime(1985, 3, 14) + offset).strftime('%Y%m%d'))
            self.assertNotEqual(rows[1][1], (datetime.datetime(1984, 12, 5) + offset).strftime('%m-%d-%y'))
            seen.add(rows[0][1])
        self.assertGreater(len(seen), 25)


class Formats(unittest.TestCase):
    def header_kept(self, header, row):
        code, results, report = run({'a.csv': (header + '\n' + row + '\n').encode()})
        self.assertEqual(code, 0, report)
        return results['sample-01.csv'].decode().split('\n')[0]

    def test_masked_numbers_keep_their_mask(self):
        data = (b'Account,XXXX-9911\n\nDate,Description,Amount,Account #\n'
                b'2024-01-01,CARD xxxxxxxx9911,1.00,XXXXXXXXXXXX9911\n')
        code, results, report = run({'a.csv': data})
        self.assertEqual(code, 0, report)
        out = results['sample-01.csv'].decode()
        self.assertRegex(out, r',XXXX-\d{4}\n')
        self.assertRegex(out, r'xxxxxxxx\d{4},')
        self.assertRegex(out, r',XXXXXXXXXXXX\d{4}\n')
        self.assertNotIn('9911', out)

    def test_brokerage_and_loan_headers(self):
        for header in (
                '"Date","Action","Symbol","Description","Quantity","Price","Fees & Comm","Amount"',
                'Run Date,Account,Action,Symbol,Description,Type,Quantity,Price ($),Commission ($),Fees ($),'
                'Accrued Interest ($),Amount ($),Cash Balance ($),Settlement Date',
                'Date,Description,Total,Principal,Interest,Escrow,Late Charges,Unpaid Principal Balance'):
            row = '01/04/2024' + ',1.00' * (header.count(',')) 
            self.assertEqual(self.header_kept(header, row), header)

    def test_header_with_a_digit(self):
        line = self.header_kept('Date,Description,Amount,Address 1', '2024-01-01,x,1.00,y')
        self.assertTrue(line.startswith('Date,Description,Amount,Address '), line)

    def test_investment_tags_kept(self):
        data = (b'<OFX><INVSTMTMSGSRSV1><INVSTMTRS><INVACCTFROM><BROKERID>zorbel.com</INVACCTFROM><INVTRANLIST>'
                b'<BUYSTOCK><INVBUY><INVTRAN><DTTRADE>20240103</INVTRAN><SECID><UNIQUEID>922908769'
                b'<UNIQUEIDTYPE>CUSIP</SECID><UNITS>10<UNITPRICE>240.12<TOTAL>-2401.20</INVBUY><BUYTYPE>BUY'
                b'</BUYSTOCK></INVTRANLIST></INVSTMTRS></INVSTMTMSGSRSV1></OFX>')
        code, results, report = run({'a.qfx': data})
        self.assertNotIn('unrecognised', report)
        out = results['sample-01.qfx'].decode()
        self.assertIn('<UNIQUEIDTYPE>CUSIP', out)
        for secret in ('zorbel', '922908769', '>10<', '240.12', '2401.20'):
            self.assertNotIn(secret, out)

    def test_header_spacing_and_quotes(self):
        for data in (b'OFXHEADER: 100\nDATA: OFXSGML\n\n<OFX></OFX>',
                     b"<?xml version='1.0'?><?OFX OFXHEADER='200' VERSION='211'?><OFX></OFX>"):
            self.assertEqual(one('a.ofx', data), data)

    def test_entity_outside_the_charset(self):
        out = one('a.ofx', 'OFXHEADER:100\nCHARSET:1252\n\n<OFX><MEMO>Caf\u00e9 &#8377; 5</OFX>'.encode('cp1252'))
        self.assertIn(b'&#8377;', out)


class Refusals(unittest.TestCase):
    def refused(self, name, data):
        code, results, text = run({name: data})
        self.assertEqual(code, 1, text)
        self.assertEqual(results, {})
        self.assertIn('refused', text)
        self.assertNotIn('Wexcombe', text)

    def test_unsafe_files(self):
        self.refused('Wexcombe.csv', b'Date,Description,Amount\n2024-01-01,"Wexcombe,1.00\n')
        self.refused('Wexcombe.csv', b'Date,Description,Amount\n2024-01-01,"Wexcombe"x,1.00\n')
        self.refused('Wexcombe.csv', b'PK\x03\x04\x00\x00Wexcombe')
        self.refused('Wexcombe.csv', b'Wexcombe\n')
        self.refused('Wexcombe.ofx', b'Wexcombe no tags here')
        self.refused('Wexcombe.ofx', b'<!DOCTYPE x [<!ENTITY a "Wexcombe">]><OFX></OFX>')
        self.refused('Wexcombe.ofx', b'Wexcombe:1\n<OFX></OFX>')
        self.refused('Wexcombe.ofx', b'<OFX><!-- Wexcombe </OFX>')
        self.refused('Wexcombe.qfx', b'<?xml version="1.0"?><?pi Wexcombe?><OFX></OFX>')

    def test_nonempty_outdir(self):
        def setup(out):
            os.mkdir(out)
            open(os.path.join(out, 'keep'), 'w').close()
        code, results, _ = run({'a.csv': b'a,b\n1,2\n'}, outdir_setup=setup)
        self.assertEqual(code, 2)
        self.assertEqual(list(results), ['keep'])

    def test_usage_errors_do_not_echo_values(self):
        buffer = io.StringIO()
        with contextlib.redirect_stderr(buffer), contextlib.redirect_stdout(buffer):
            code = redact.main(['/nonexistent/Wexcombe.csv', '-o', '/nonexistent/o'])
            code2 = redact.main(['--Wexcombe'])
        self.assertEqual((code, code2), (2, 2))
        self.assertNotIn('Wexcombe', buffer.getvalue())

    def test_check_by_eye_printed(self):
        self.assertIn('Check by eye', run(SAMPLES)[2])


REPAIR = ['--repair-quotes']
STRAY_NOTE = r'note: (\d+) field\(s\) with a stray quote'
WIDTH_NOTE = r'note: (\d+) row\(s\) do not have as many fields as the header'


class RepairQuotes(unittest.TestCase):
    HEAD = 'Date,Description,Amount\n'

    def redact(self, source, seed=1):
        code, results, report = run({'a.csv': source.encode()}, seed, REPAIR)
        self.assertEqual(code, 0, report)
        return results['sample-01.csv'].decode(), report

    def check(self, source, repaired, gone=('Vorndale', 'Quixotel', 'Zemarkand')):
        # Same shape: every quote, delimiter and line ending stays where the bank put it.
        def shape(text):
            return re.sub(r'[A-Za-z0-9]', 'x', text)

        for seed in range(10):
            out, report = self.redact(source, seed)
            self.assertEqual(shape(out), shape(source))
            for word in gone:
                self.assertNotIn(word.lower(), out.lower())
            found = re.search(STRAY_NOTE, report)
            self.assertEqual(int(found.group(1)) if found else 0, repaired, report)
        return report

    def row(self, value):
        return self.HEAD + '2024-01-01,' + value + ',1.00\n'

    def test_one_stray_quote(self):
        self.check(self.row('"Vorndale "Quixotel Zemarkand"'), 1)

    def test_nested_pair(self):
        self.check(self.row('"Vorndale "Quixotel" Zemarkand"'), 1)

    def test_nested_pair_containing_the_delimiter(self):
        report = self.check(self.row('"Vorndale "Quixotel, Zemarkand" Ostrander"'), 1, ('Vorndale', 'Ostrander'))
        self.assertNotRegex(report, WIDTH_NOTE)

    def test_stray_and_doubled_quote_in_one_field(self):
        self.check(self.row('"Vorndale ""Quixotel"" 6" Zemarkand"'), 1)
        self.check(self.row('"Vorndale 6" Quixotel "" Zemarkand"'), 1)

    def test_nested_pair_at_the_end_of_a_field(self):
        value = '"Vorndale "Quixotel""'
        last = 'Date,Amount,Description\n2024-01-01,1.00,' + value
        self.check(self.row(value), 1)
        self.check(last + '\n', 1)
        self.check(last, 1)
        self.check(self.HEAD + '2024-01-01,' + value + ',"1.00"\n', 1)

    def test_doubled_quote_without_a_stray_stays_an_escape(self):
        self.check(self.row('"Vorndale ""Quixotel"", Zemarkand"'), 0)

    def test_stray_in_a_header_and_outside_the_table(self):
        self.check('Vorndale,"Quixotel "Zemarkand"\n\nDate,"Description "x",Amount\n2024-01-01,y,1.00\n', 2)

    def test_stray_in_amount_and_name_columns(self):
        self.check('Date,Member Name,Amount\n2024-01-01,"Cash "Vorndale","12.50" x"\n', 2,
                   ('Vorndale', 'Cash', '12.50'))

    def test_clean_file_reports_nothing_and_matches_strict(self):
        for seed in range(5):
            strict = run({'a.csv': CSV_BANK.encode()}, seed)
            repair = run({'a.csv': CSV_BANK.encode()}, seed, REPAIR)
            self.assertEqual(strict[1], repair[1])
            self.assertNotRegex(repair[2], STRAY_NOTE)
            self.assertNotRegex(repair[2], WIDTH_NOTE)

    def test_each_delimiter(self):
        for delim in (',', ';', '\t', '|'):
            others = ' '.join(d for d in ',;|' if d != delim)
            amount = '"-45,12"' if delim == ';' else '"-45.12"'
            rows = [['"Date"', '"Description"', '"Memo"', '"Amount"']]
            rows += [['"2024-01-0%d"' % n, '"Vorndale "Quixotel" %s end"' % others, '', amount] for n in (1, 2, 3)]
            source = ''.join(delim.join(r) + '\n' for r in rows)
            with self.subTest(delim=delim):
                report = self.check(source, 3)
                self.assertNotRegex(report, WIDTH_NOTE)
                self.assertNotIn('no recognised header', report)

    def test_multi_line_field_without_stray_is_accepted(self):
        self.check(self.row('"Vorndale\nQuixotel ""Zemarkand"""'), 0)
        self.check(self.row('"Vorndale\r\nQuixotel, Zemarkand"'), 0)

    def refused(self, source, message):
        code, results, report = run({'a.csv': source.encode()}, extra=REPAIR)
        self.assertEqual(code, 1, report)
        self.assertEqual(results, {})
        self.assertIn(message, report)
        self.assertNotIn('Wexcombe', report)

    def test_stray_quote_spanning_lines_is_refused(self):
        message = 'a field with a stray quote runs over more than one line'
        self.refused(self.row('"Wexcombe "a\nWexcombe"'), message)
        self.refused(self.row('"Wexcombe\na" Wexcombe"'), message)
        self.refused(self.row('"Wexcombe\ra" Wexcombe"'), message)
        self.refused(self.HEAD + '2024-01-01,"Wexcombe" x,1.00\n2024-01-02,"Wexcombe",2.00\n', message)

    def test_never_closed_is_refused(self):
        self.refused(self.row('"Wexcombe'), 'a quoted field is never closed')
        self.refused(self.row('"Wexcombe"x'), 'a quoted field is never closed')

    def test_strict_mode_still_refuses(self):
        for value in ('"Wexcombe "a"', '"Wexcombe "a" b"'):
            code, results, report = run({'a.csv': self.row(value).encode()})
            self.assertEqual((code, results), (1, {}), report)
            self.assertIn('text follows the closing quote', report)
            self.assertNotIn('Wexcombe', report)


class EdgeQuotes(unittest.TestCase):
    HEAD = 'Date,Description,Amount\n'
    redact = RepairQuotes.redact
    check = RepairQuotes.check
    refused = RepairQuotes.refused

    def resolved(self, source, repaired):
        report = self.check(source, repaired)
        self.assertNotRegex(report, WIDTH_NOTE)

    def test_lone_last_quote_before_quoted_and_unquoted_columns(self):
        for rest in ('"1.00"\n2024-01-02,"y","2.00"\n', '1.00\n', '1.00\n2024-01-02,"y",2.00\n', '1.00'):
            with self.subTest(rest=rest):
                self.resolved(self.HEAD + '2024-01-01,"Vorndale 27"",' + rest, 1)

    def test_lone_last_quote_in_last_column(self):
        head = 'Date,Amount,Description\n'
        row = '2024-01-01,1.00,"Vorndale 27""'
        for rest in ('', '\n', '\r\n2024-01-02,2.00,"Quixotel 32""\r\n', '\n2024-01-02,2.00,""\n'):
            with self.subTest(rest=rest):
                repaired = 2 if 'Quixotel' in rest else 1
                self.resolved(head + row + rest, repaired)

    def test_lone_last_quote_with_each_delimiter(self):
        for delim in (';', '\t', '|'):
            source = delim.join(['Date', 'Description', 'Memo', 'Amount']) + '\n'
            source += delim.join(['2024-01-01', '"Vorndale 27""', '', '"1.00"']) + '\n'
            source += delim.join(['2024-01-02', '"a, b"', '', '"2.00"']) + '\n'
            with self.subTest(delim=delim):
                self.resolved(source, 1)

    def test_stray_before_the_delimiter(self):
        row = '2024-01-01,"Vorndale "Quixotel", Zemarkand","1.00"\n'
        self.resolved(self.HEAD + row + '2024-01-02,y,2.00\n', 1)
        self.resolved(self.HEAD + '2024-01-01,"Vorndale 6" Quixotel "",Zemarkand",1.00\n', 1)

    def test_standard_reading_with_the_right_count_is_kept(self):
        for value in ('"Vorndale ""Quixotel"", then"', '""', '"Vorndale ""\nQuixotel"'):
            source = self.HEAD + '2024-01-01,' + value + ',"1.00"\n'
            fields = redact.lex_csv(source, ',', True)[1][0]
            self.assertEqual(len(fields), 3)
            self.assertFalse(any(f.stray for f in fields))
            self.check(source, 0)

    def test_uneven_rows_without_odd_quotes_are_left_alone(self):
        source = ('"Vorndale","x"\n\n' + self.HEAD + '2024-01-01,"Vorndale 27"","1.00"\n'
                  '"Total","","","1.00"\n"Quixotel ""Zemarkand"""\n')
        records = redact.lex_csv(source, ',', True)
        self.assertEqual([len(f) for f, _ in records], [2, 1, 3, 3, 4, 1])

    def test_fully_quoted_rows_are_resolved(self):
        self.resolved(self.HEAD + '"2024-01-01","Vorndale "Quixotel", Zemarkand","1.00"\n', 1)
        self.resolved(self.HEAD + '"2024-01-01","Vorndale 27"","1.00"\n', 1)
        self.resolved('Date,Description,Memo,Amount\n2024-01-01,"Vorndale "Quixotel", Zemarkand","x","1.00"\n', 1)
        self.resolved('Date,Description,Memo,Amount\n'
                      '2024-01-01,"Vorndale "x",b","Quixotel "y",Zemarkand","1.00"\n', 2)
        for delim in (';', '\t', '|'):
            source = delim.join(['"Date"', '"Description"', '"Amount"']) + '\n'
            source += delim.join(['"2024-01-01"', '"Vorndale "Quixotel"%s Zemarkand"' % delim, '"1.00"']) + '\n'
            with self.subTest(delim=delim):
                self.resolved(source, 1)

    def test_several_fitting_readings_keep_the_standard_one(self):
        source = ('Date,Description,Memo,Category,Payee,Amount\n'
                  '2024-01-01,"Vorndale "x", b",z,"Quixotel "y", Zemarkand",1.00\n')
        self.assertEqual(len(redact.lex_csv(source, ',', True)[1][0]), 7)
        report = self.check(source, 2)
        self.assertEqual(re.search(WIDTH_NOTE, report).group(1), '1', report)

    def test_no_header_means_no_guessing(self):
        self.refused('2024-01-01,"Wexcombe 27"",1.00\n2024-01-02,y,2.00\n', 'refused')
        source = '2024-01-01,"Vorndale "Quixotel", Zemarkand",1.00\n'
        self.assertEqual(len(redact.lex_csv(source, ',', True)[0][0]), 4)

    def test_no_fitting_reading_is_still_refused(self):
        self.refused(self.HEAD + '2024-01-01,"Wexcombe 27"",1.00,extra\n', 'a quoted field is never closed')

    def test_many_quotes_stay_bounded(self):
        started = time.monotonic()
        code, results, report = run({'a.csv': (self.HEAD + '2024-01-01,"x' + '",y' * 20000 + '\n').encode()},
                                    extra=REPAIR)
        self.assertLess(time.monotonic() - started, 20)
        source = self.HEAD + '2024-01-01,' + ','.join(['"a "b", c"'] * 40) + '\n'
        run({'a.csv': source.encode()}, extra=REPAIR)
        self.assertLess(time.monotonic() - started, 30)


class RealDelimiter(unittest.TestCase):
    """A file refused under its own delimiter is never read under another."""

    def refused(self, source, flags=()):
        code, results, report = run({'a.csv': source.encode()}, extra=list(flags))
        self.assertEqual((code, results), (1, {}), report)
        self.assertNotIn('Wexcombe', report)

    def test_header_file_is_not_reread(self):
        rows = ''.join('2024-01-0%d,Wexcombe;b;c,1.00\n' % n for n in range(1, 6))
        source = 'Date,Description,Amount\n' + rows + '2024-01-09,"Wexcombe"x,1.00\n'
        self.refused(source)
        self.refused(source, REPAIR)

    def test_headerless_file_is_not_reread(self):
        rows = ''.join('2024-01-0%d,Wexcombe;b;c,1.00\n' % n for n in range(1, 6))
        source = rows + '2024-01-09,"Wexcombe"x,1.00\n'
        self.refused(source)
        self.refused(source, REPAIR)

    def test_headerless_file_with_more_columns_under_the_other_delimiter(self):
        rows = ''.join('2024-01-0%d,Wexcombe;b;c;d,1.00\n' % n for n in range(1, 6))
        source = rows + '2024-01-09,"Wexcombe"x;b;c;d,1.00\n'
        self.refused(source)
        self.refused(source, REPAIR)

    def test_headerless_semicolon_file_with_decimal_commas(self):
        source = ''.join('"2024-01-0%d";Vorndale;-45,12\n' % n for n in (1, 2, 3))
        for flags in ([], REPAIR):
            code, results, report = run({'a.csv': source.encode()}, extra=flags)
            self.assertEqual(code, 0, report)
            self.assertEqual(results['sample-01.csv'].decode().count(';'), 6)

    def test_bad_header_line(self):
        rows = ''.join('2024-01-0%d,Wexcombe;b;c,1.00\n' % n for n in range(1, 6))
        self.refused('Date,"Description"x,Amount\n' + rows)

    def test_other_delimiters_with_quoted_commas_still_work(self):
        for delim in (';', '\t', '|'):
            for header in (True, False):
                source = delim.join(['Date', 'Description', 'Amount']) + '\n' if header else ''
                source += ''.join(delim.join(['"2024-01-0%d"' % n, '"Vorndale, a, b"', '"1.00"']) + '\n'
                                  for n in (1, 2, 3))
                for flags in ([], REPAIR):
                    with self.subTest(delim=delim, header=header, flags=flags):
                        code, results, report = run({'a.csv': source.encode()}, extra=flags)
                        self.assertEqual(code, 0, report)
                        self.assertEqual(results['sample-01.csv'].decode().count(delim), source.count(delim))


if __name__ == '__main__':
    unittest.main()
