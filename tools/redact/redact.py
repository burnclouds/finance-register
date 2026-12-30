#!/usr/bin/env python3
"""Redact bank and card exports (CSV, OFX, QFX, QBO) into harmless samples.

Allowlist rule: every value is replaced unless it is known to be safe. Recognising
a value's kind decides how it is replaced, never whether. Messages never quote
file contents or file names.
"""
import argparse
import codecs
import datetime
import html
import os
import re
import secrets
import string
import sys
import unicodedata

EXTENSIONS = ('.csv', '.ofx', '.qfx', '.qbo')
MAX_BYTES = 20 * 1024 * 1024

# Whole words only. Keep this short: a word here is never replaced.
BANK_WORDS = frozenset('''
    pos ach atm debit credit transfer check deposit withdrawal payment fee interest purchase
    refund online card checking savings pending posted recurring direct autopay wire mobile
    service charge reversal balance adjustment dividend cash transaction ref usd
    to from of for and
'''.split())

HEADER_WORDS = BANK_WORDS | frozenset('''
    date posting post trans amount description payee name memo category subcategory type number
    no account acct reference running available currency status details merchant city state
    country zip slip or debits credits withdrawals deposits fees original member extended
    appears as statement address code serial routing bank effective settlement value bal amt
    id cr dr at on in action symbol quantity qty price commission commissions comm run accrued settle
    trade shares share security investment principal escrow late charges unpaid total loan borrower
'''.split())

CURRENCIES = frozenset('USD CAD EUR GBP JPY AUD NZD CHF MXN CNY HKD SGD SEK NOK DKK INR BRL ZAR'.split())
# CSV columns that identify a person or place: not even bank words are kept there.
IDENTITY_WORDS = frozenset('name member holder owner borrower customer city state address country'.split())
MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august',
          'september', 'october', 'november', 'december']


# Zone names change with daylight saving, which gives away the date shift.
ZONES = frozenset('est edt cst cdt mst mdt pst pdt akst akdt hst gmt bst cet cest'.split())
BRACKET_ZONE = re.compile(r'\[(?:[+\-]\d\d?(?:\.\d+)?(?::[A-Za-z]{3,4})?|\d\d?(?:\.\d+)?:[A-Za-z]{3,4})\]', re.ASCII)


class Refuse(Exception):
    """A file cannot be redacted safely. The message is fixed text, never file content."""


def default_rng():
    return secrets.SystemRandom()


def is_word_char(ch):
    return unicodedata.category(ch)[0] in 'LNM'


def safe_other(ch):
    """A non-word character: keep ASCII punctuation, spaces and currency signs only."""
    if ch in '\t\r\n' or ' ' <= ch <= '~' or ch == '\u2212':
        return ch
    category = unicodedata.category(ch)
    if category in ('Sc', 'Zs'):
        return ch
    return '-'


class Redactor:
    """One per run: holds the mappings, which are never written anywhere."""

    def __init__(self, rng, avoid=frozenset()):
        self.rng = rng
        self.avoid = avoid  # risky words found anywhere in the inputs
        self.offset = datetime.timedelta(days=rng.choice((-1, 1)) * rng.randint(40, 700))
        self.words = {}
        self.used = set()
        self.amounts = {}

    # ----- words -----
    def word(self, token, strict=False):
        masked = re.fullmatch(r'([Xx]{2,})(\d*)', token)
        if masked:  # "XXXX1234": keep the mask, replace the digits
            return masked.group(1) + (self.word(masked.group(2)) if masked.group(2) else '')
        key = ''.join(c.lower()[0] for c in token)
        if key in ZONES:
            return 'UTC'
        if key in BANK_WORDS and not strict:
            return token
        if key not in self.words:
            for _ in range(1000):
                made = ''.join(
                    self.rng.choice(string.digits if unicodedata.category(c)[0] == 'N' else string.ascii_lowercase)
                    for c in key)
                if (made != key and made not in BANK_WORDS and made not in self.avoid
                        and (len(key) < 4 or made not in self.used)):
                    break
            self.words[key] = made
            self.used.add(made)
        made = self.words[key]
        return ''.join(m.upper() if c.isupper() or c.istitle() else m for c, m in zip(token, made))

    def tokens(self, text, strict=False):
        """Replace every word; no date or amount reading (identifiers go here)."""
        return '[0:UTC]'.join(self._words(part, strict) for part in BRACKET_ZONE.split(text))

    def _words(self, text, strict):
        out, run = [], []
        for ch in text:
            if is_word_char(ch):
                run.append(ch)
                continue
            if run:
                out.append(self.word(''.join(run), strict))
                run = []
            out.append(safe_other(ch))
        if run:
            out.append(self.word(''.join(run), strict))
        return ''.join(out)

    # ----- amounts -----
    def _digits(self, length, nonzero_first):
        digits = [self.rng.choice(string.digits) for _ in range(length)]
        if nonzero_first and digits:
            digits[0] = self.rng.choice('123456789')
        return ''.join(digits)

    def mapped_digits(self, whole, fraction):
        """Map a magnitude, given as integer and fraction digit strings, to new digits."""
        whole = whole.lstrip('0')
        fraction = fraction.rstrip('0')
        if not whole and not fraction:
            return '', ''
        key = (whole, fraction)
        if key not in self.amounts:
            places = max(2, len(fraction))
            while True:
                made = (self._digits(len(whole), True), self._digits(places, not whole))
                # The part that will be shown must differ: the fraction is cut to the original length.
                changed = made[0] != whole if whole else not made[1].startswith(fraction)
                if changed and made[0] not in self.avoid:
                    break
            self.amounts[key] = made
        return self.amounts[key]

    def amount(self, parsed):
        """Same layout, new digits."""
        whole, fraction = parsed.whole, parsed.fraction
        new_whole, new_fraction = self.mapped_digits(whole, fraction)
        new_whole = new_whole.rjust(len(whole), '0')
        new_fraction = new_fraction[:len(fraction)].ljust(len(fraction), '0')
        digits = iter(new_whole + new_fraction)
        num = ''.join(next(digits) if c.isdigit() else c for c in parsed.num)
        return parsed.pre + num + parsed.post

    def fresh_cents(self, cents):
        """A random value with as many digits, outside the shared mapping."""
        if not cents:
            return 0
        made = int(self._digits(len(str(abs(cents))), True))
        return -made if cents < 0 else made

    def new_cents(self, parsed):
        return parse_amount(self.amount(parsed)).cents


# ----- amounts: parsing and formatting -----
AMOUNT_RE = re.compile(
    r'(?P<pre>\s*[+\-\u2212(]?\s*[$€£¥]?\s*[+\-\u2212]?\s*)'
    r'(?P<num>\d{1,3}(?:(?P<group>[, .\'\u00a0])\d{3})(?:(?P=group)\d{3})*(?:[.,]\d+)?|\d+(?:[.,]\d*)?|[.,]\d+)'
    r'(?P<post>\s*[$€£¥]?\s*[)\-+\u2212]?\s*(?:CR|DR|' + '|'.join(sorted(CURRENCIES)) + r')?\s*)', re.ASCII)


class Amount:
    def __init__(self, match):
        self.pre, self.num, self.post = match.group('pre', 'num', 'post')
        self.decimal = ''
        self.group = match.group('group') or ''
        found = re.search(r'[.,](\d*)$', self.num)
        # A separator that is also the group separator is not a decimal point.
        if found and found.group(0)[0] != self.group:
            self.decimal = found.group(0)[0]
            self.whole = re.sub(r'\D', '', self.num[:found.start()])
            self.fraction = found.group(1)
        else:
            self.whole = re.sub(r'\D', '', self.num)
            self.fraction = ''
        edges = self.pre + self.post
        self.negative = any(c in edges for c in '-\u2212(') or 'DR' in self.post
        cents = int(self.whole or '0') * 100 + int((self.fraction + '00')[:2])
        self.cents = -cents if self.negative else cents


def parse_amount(text):
    match = AMOUNT_RE.fullmatch(text)
    return Amount(match) if match else None


def format_like(parsed, cents):
    """Write a signed number of cents in the layout of an existing amount."""
    whole, part = divmod(abs(cents), 100)
    body = str(whole)
    if parsed.group or (len(parsed.whole) > 3 and ',' in parsed.num and parsed.decimal != ','):
        body = format(whole, ',d').replace(',', parsed.group or ',')
    if parsed.fraction or part:
        places = len(parsed.fraction) or 2
        body += (parsed.decimal or '.') + ('%02d' % part)[:places].ljust(places, '0')
    pre, post = parsed.pre, parsed.post
    if (cents < 0) != parsed.negative and cents != 0:
        if cents < 0:
            pre = '-' + pre.replace('+', '')
        else:
            pre = re.sub(r'[\-\u2212(]', '', pre)
            post = re.sub(r'[\-\u2212)]', '', post).replace('DR', 'CR')
    return pre + body + post


# ----- dates -----
MONTH_NAME = (r'(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|'
              r'Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)')
BEFORE = r'(?<![A-Za-z0-9/.\-])'
AFTER = r'(?![A-Za-z0-9/\-]|\.\d)'
DATE_PATTERNS = [
    BEFORE + r'(?P<y>(?:19|20)\d\d)(?P<s>[\-/.])(?P<m>\d\d?)(?P=s)(?P<d>\d\d?)' + AFTER,
    BEFORE + r'(?P<a>\d\d?)(?P<s>[\-/.])(?P<b>\d\d?)(?P=s)(?P<y>(?:19|20)?\d\d)' + AFTER,
    r'(?<![A-Za-z0-9])(?P<mon>' + MONTH_NAME + r')(?P<s1>\.?[ \-])(?P<d>\d\d?)'
    r'(?:(?P<s2>,? |\-)(?P<y>(?:19|20)\d\d|\d\d))?' + AFTER,
    r'(?<![A-Za-z0-9])(?P<d>\d\d?)(?P<s1>[ \-])(?P<mon>' + MONTH_NAME + r')'
    r'(?:(?P<s2>[ \-])(?P<y>(?:19|20)\d\d|\d\d))?' + AFTER,
    BEFORE + r'(?P<a>\d\d?)(?P<s>/)(?P<b>\d\d?)' + AFTER,
]
DATE_RE = [re.compile(p, re.IGNORECASE | re.ASCII) for p in DATE_PATTERNS]
COMPACT_DATE = re.compile(r'(?P<y>(?:19|20)\d\d)(?P<m>\d\d)(?P<d>\d\d)', re.ASCII)
TIME_SUFFIX = re.compile(r'(?:[ T]\d\d?:\d\d(?::\d\d(?:\.\d+)?)?(?: ?[AaPp][Mm])?(?:Z|[+\-]\d\d:?\d\d)?(?: ?(?:[ECMP][SD]?T|AK[SD]T|HST|UTC|GMT))?)?', re.ASCII)
BARE_TIME = re.compile(r'\s*\d\d?:\d\d(?::\d\d(?:\.\d+)?)?(?: ?[AaPp][Mm])?(?:Z|[+\-]\d\d:?\d\d)?\s*', re.ASCII)


class Style:
    def __init__(self, dayfirst=False, padded=True):
        self.dayfirst = dayfirst
        self.padded = padded


def style_for(values):
    """Work out day/month order and zero padding from a column of values."""
    dayfirst, padded = False, True
    for value in values:
        match = re.match(r'\s*(\d\d?)([\-/.])(\d\d?)\2(?:19|20)?\d\d(?![\d\-/.])', value, re.ASCII)
        if not match:
            continue
        a, b = match.group(1), match.group(3)
        if int(a) > 12 or (match.group(2) == '.' and int(b) <= 12):
            dayfirst = True
        if len(a) == 1 or len(b) == 1:
            padded = False
    return Style(dayfirst, padded)


def year_of(text):
    value = int(text)
    if len(text) == 2:
        value += 2000 if value < 70 else 1900
    return value


def shift_match(match, redactor, style, row_year):
    """The shifted date written like the match, or None if it is not a real date."""
    groups = match.groupdict()
    try:
        year_text = groups.get('y')
        year = year_of(year_text) if year_text else (row_year or 2024)
        name = groups.get('mon')
        first = 'm'
        if name:
            month = next(i for i, m in enumerate(MONTHS, 1) if m.startswith(name.lower()[:3]))
            day = int(groups['d'])
        elif groups.get('a'):
            a, b = int(groups['a']), int(groups['b'])
            first = 'd' if (a > 12 or (style.dayfirst and b <= 12)) else 'm'
            month, day = (b, a) if first == 'd' else (a, b)
        else:
            month, day = int(groups['m']), int(groups['d'])
        new = datetime.date(year, month, day) + redactor.offset
    except (ValueError, OverflowError, StopIteration):
        return None

    short = [len(groups[g]) == 1 for g in ('a', 'b', 'm', 'd') if groups.get(g)]
    padded = style.padded and not any(short)

    def number(value):
        return '%02d' % value if padded else str(value)

    pieces = {}
    if year_text:
        pieces['y'] = '%02d' % (new.year % 100) if len(year_text) == 2 else str(new.year)
    if name:
        word = MONTHS[new.month - 1]
        if len(name) <= 3 or name.lower() == 'sept':
            word = word[:3]
        pieces['mon'] = word.upper() if name.isupper() else word if name.islower() else word.title()
        pieces['d'] = number(new.day) if len(groups['d']) == 2 and groups['d'][0] == '0' else str(new.day)
    elif groups.get('a'):
        pieces['a'], pieces['b'] = [number(v) for v in
                                    ((new.day, new.month) if first == 'd' else (new.month, new.day))]
    else:
        pieces['m'], pieces['d'] = number(new.month), number(new.day)

    out, position = [], match.start()
    for group in sorted(pieces, key=match.start):
        out.append(match.string[position:match.start(group)])
        out.append(pieces[group])
        position = match.end(group)
    out.append(match.string[position:match.end()])
    return ''.join(out)


def fixed_time(suffix):
    """Noon UTC in the same layout: real times show daylight saving, which gives away the date shift."""
    named = re.search(r' ?[A-Za-z]{2,4}$', suffix)
    if named and named.group(0).strip().lower() not in ('am', 'pm'):
        space = ' ' if named.group(0).startswith(' ') else ''
        return fixed_time(suffix[:named.start()]) + space + 'UTC'
    zone = re.search(r'Z|[+\-]\d\d:?\d\d$', suffix)
    clock, zone = (suffix[:zone.start()], zone.group(0)) if zone else (suffix, '')
    found = re.match(r'([ T]?)\d\d?(.*)', clock)
    if found:  # hour 12, every other digit zero
        clock = found.group(1) + '12' + re.sub(r'\d', '0', found.group(2))
    clock = re.sub(r'[Aa](?=[Mm])', lambda m: 'P' if m.group(0) == 'A' else 'p', clock)
    return clock + re.sub(r'\d', '0', zone).replace('-', '+')


# A bare number or a dotted/dashed group with a two-digit year may well be an identifier.
MAYBE_ID = re.compile(r'\s*(?:\d{8}|\d\d?([\-.])\d\d?\1\d\d)\s*', re.ASCII)


def whole_date(value, redactor, style, date_column=True):
    """Shift a value that is entirely a date (optionally with a time). Returns (text, year) or None."""
    body = value.strip()
    if not body or (not date_column and MAYBE_ID.fullmatch(value)):
        return None
    lead = value[:len(value) - len(value.lstrip())]
    tail = value[len(value.rstrip()):]
    iso = re.match(r'(\d{4}-\d\d-\d\d)T\d', body, re.ASCII)
    for pattern in DATE_RE[:4] + [COMPACT_DATE]:
        match = pattern.match(iso.group(1) if iso else body)  # the date patterns stop at a letter
        if match and TIME_SUFFIX.fullmatch(body, match.end()):
            shifted = shift_match(match, redactor, style, None)
            if shifted is not None:
                year = match.group('y')
                return lead + shifted + fixed_time(body[match.end():]) + tail, year_of(year) if year else None
    return None


TEXT_AMOUNT = re.compile(
    r'(?<![A-Za-z0-9.,])(?:[$€£¥] ?-?\d+(?:,\d{3})*(?:\.\d+)?|-?(?:\d{1,3}(?:,\d{3})+|\d+)\.\d\d)'
    r'(?![A-Za-z0-9]|[.,]\d)', re.ASCII)


def free_text(value, redactor, style, row_year=None, strict=False):
    """Descriptions, memos, names: shift dates, scramble amounts, replace every other word."""
    spans = []

    def claim(start, end, text):
        if all(end <= s or start >= e for s, e, _ in spans):
            spans.append((start, end, text))

    for pattern in DATE_RE:
        for match in pattern.finditer(value):
            shifted = shift_match(match, redactor, style, row_year)
            if shifted is not None:
                claim(match.start(), match.end(), shifted)
    for match in TEXT_AMOUNT.finditer(value):
        parsed = parse_amount(match.group(0))
        if parsed:
            claim(match.start(), match.end(), redactor.amount(parsed))

    out, position = [], 0
    for start, end, text in sorted(spans):
        out.append(redactor.tokens(value[position:start], strict))
        out.append(text)
        position = end
    out.append(redactor.tokens(value[position:], strict))
    return ''.join(out)


# ----- CSV -----
class Field:
    def __init__(self, value, before='', quoted=False, after='', stray=False):
        self.value, self.before, self.quoted, self.after = value, before, quoted, after
        # A stray (unescaped) quote: value is the raw text between the outer quotes, "" included.
        self.stray = stray

    def render(self):
        if self.quoted:
            value = self.value if self.stray else self.value.replace('"', '""')
            return self.before + '"' + value + '"' + self.after
        return self.before + self.value + self.after


def field_end(text, i, delim):
    """Where the spaces and tabs at i stop, and whether the field may end there."""
    while i < len(text) and text[i] in ' \t' and text[i] != delim:
        i += 1
    return i, i == len(text) or text[i] == delim or text[i] in '\r\n'


def made_field(inner, before, after):
    """A quoted field from the raw text between its outer quotes."""
    stray = '"' in inner.replace('""', '')
    return Field(inner if stray else inner.replace('""', '"'), before, True, after, stray)


def quoted_field(text, i, delim, before, repair_quotes):
    """Read a quoted field from just after its opening quote. Returns (field, next position).

    In repair mode only a quote at the end of a field closes it; any other lone quote is
    part of the value.
    """
    begin, parts, strays = i, [], 0
    while True:
        end = text.find('"', i)
        if end < 0:
            raise Refuse('a quoted field is never closed')
        parts.append(text[i:end])
        i = end + 1
        if text.startswith('"', i):
            # "Pay "Nick"" at the end of a field: with a stray quote still open, the first
            # quote of the pair closes it and the second closes the field.
            if not (strays % 2 and field_end(text, i + 1, delim)[1]):
                parts.append('"')
                i += 1
                continue
            strays += 1
            parts.append('"')
            end, i = i, i + 1
        after_end, ends = field_end(text, i, delim)
        if ends:
            break
        if not repair_quotes:
            raise Refuse('text follows the closing quote of a field')
        strays += 1
        parts.append('"')
    value = ''.join(parts)
    if strays:
        value = text[begin:end]
        if '\r' in value or '\n' in value:
            raise Refuse('a field with a stray quote runs over more than one line')
    return Field(value, before, True, text[i:after_end], bool(strays)), after_end


def opening_quote(delim):
    return re.compile(r'[ \t]*=?"' if delim != '\t' else r' *=?"')


def read_record(text, i, delim, repair_quotes):
    """Read one record the standard way. Returns (fields, line ending, next position)."""
    fields, size, opening = [], len(text), opening_quote(delim)
    while True:
        match = opening.match(text, i)
        if match:
            field, i = quoted_field(text, match.end(), delim, match.group(0)[:-1], repair_quotes)
            fields.append(field)
        else:
            start = i
            while i < size and text[i] != delim and text[i] not in '\r\n':
                i += 1
            fields.append(Field(text[start:i]))
        if i < size and text[i] == delim:
            i += 1
            if i == size:
                fields.append(Field(''))
                return fields, '', i
            continue
        eol = ''
        if text.startswith('\r\n', i):
            eol = '\r\n'
        elif i < size:
            eol = text[i]
        return fields, eol, i + len(eol)


def fits(fields, width):
    """A table row: the header's field count, extra blank fields allowed."""
    return len(fields) >= width and not any(f.value.strip() for f in fields[width:])


def odd_quotes(fields, delim):
    """Whether some quoted field could also be read another way."""
    before_end = re.compile('"' + (r'[ \t]*' if delim != '\t' else ' *') + re.escape(delim))
    return any(f.quoted and (f.stray or before_end.search(f.value)) for f in fields)


# Limits on the search for another reading; a line beyond them is not guessed at.
MAX_LINE, MAX_CLOSERS, MAX_WIDTH = 10000, 64, 200


def only_reading(text, i, delim, width):
    """The single way to read the line at i as a table row, or None if there is none or several.

    Any quote at the end of a field may or may not close it. The search never leaves the line.
    """
    found = re.compile(r'[\r\n]').search(text, i)
    end = found.start() if found else len(text)
    line = text[i:end]
    if len(line) > MAX_LINE or width > MAX_WIDTH:
        return None
    closers = [q for q, c in enumerate(line) if c == '"' and field_end(line, q + 1, delim)[1]]
    if len(closers) > MAX_CLOSERS:
        return None
    opening = opening_quote(delim)

    def choices(start):
        """Each way to read one field at start: (field, where it stops)."""
        match = opening.match(line, start)
        if match:
            for q in closers:
                if q >= match.end():
                    stop = field_end(line, q + 1, delim)[0]
                    yield made_field(line[match.end():q], match.group(0)[:-1], line[q + 1:stop]), stop
                    # Quote, delimiter, quote is a real boundary: no field runs across it.
                    if line.startswith(delim + '"', stop):
                        break
        else:
            stop = line.find(delim, start)
            stop = len(line) if stop < 0 else stop
            yield Field(line[start:stop]), stop

    # Work backwards over the places a field can start. ways[start][n] holds up to two
    # readings of the rest of the line after n fields (n stops counting at the width).
    ways = {}
    for start in sorted({0} | {j + 1 for j, c in enumerate(line) if c == delim}, reverse=True):
        options = list(choices(start))
        row = []
        for done in range(width + 1):
            results = []
            for field, stop in options:
                if done >= width and field.value.strip():
                    continue
                count = min(done + 1, width)
                if stop == len(line):
                    if count == width:
                        results.append((field, None))
                elif ways[stop + 1][count]:
                    # Two readings of the rest make two readings from here.
                    results.extend([(field, stop + 1)] * len(ways[stop + 1][count]))
                if len(results) > 1:
                    break
            row.append(results[:2])
        ways[start] = row

    if len(ways[0][0]) != 1:
        return None
    fields, start, done = [], 0, 0
    while start is not None:
        field, start = ways[start][done][0]
        fields.append(field)
        done = min(done + 1, width)
    eol = '\r\n' if text.startswith('\r\n', end) else text[end:end + 1]
    return fields, eol, end + len(eol)


def lex_csv(text, delim, repair_quotes=False):
    """Lossless split into records of (fields, line ending).

    In repair mode, a row below a recognised header that the standard reading cannot fit
    to the header's field count is taken the one other way that does fit, if only one does.
    """
    records, i, width = [], 0, None
    while i < len(text):
        fields, problem = None, None
        try:
            fields, eol, after = read_record(text, i, delim, repair_quotes)
        except Refuse as refusal:
            problem = refusal
        if repair_quotes and width and (problem or (not fits(fields, width) and odd_quotes(fields, delim))):
            other = only_reading(text, i, delim, width)
            if other:
                fields, eol, after = other
        if fields is None:
            raise problem
        if width is None and find_header([(fields, eol)]) == 0:
            width = len(fields)
        records.append((fields, eol))
        i = after
    return records


def header_cells(text, delim):
    """The size of the largest line that looks like a header for delim, quotes ignored."""
    best = 0
    for line in text.splitlines():
        cells = [Field(c.strip().strip('"')) for c in line.split(delim)]
        if len(cells) > best and find_header([(cells, '')]) == 0:
            best = len(cells)
    return best


def even_score(text, delim):
    """How evenly delim splits the lines, ignoring anything between pairs of quotes."""
    lines = re.sub(r'"[^"\r\n]*"', 'q', text).splitlines()
    widths = [line.count(delim) + 1 for line in lines if delim in line]
    if not widths:
        return 0
    common = max(set(widths), key=widths.count)
    return widths.count(common) * 1000 + common


def mostly_readable(text, delim, repair_quotes):
    """Whether at least half the lines holding delim read cleanly, taken one at a time."""
    lines = [line for line in text.splitlines() if delim in line]
    clean = 0
    for line in lines:
        try:
            clean += len(read_record(line, 0, delim, repair_quotes)[0]) > 1
        except Refuse:
            pass
    return bool(lines) and 2 * clean >= len(lines)


def split_csv(text, repair_quotes=False):
    best, best_score, used, refused = None, 0, None, []
    for delim in (',', ';', '\t', '|'):
        try:
            records = lex_csv(text, delim, repair_quotes)
        except Refuse as problem:
            if delim in text:
                refused.append((delim, problem))
            continue
        widths = [len(f) for f, _ in records if len(f) > 1]
        if widths:
            common = max(set(widths), key=widths.count)
            score = widths.count(common) * 1000 + common
            if score > best_score:
                best, best_score, used = records, score, delim
    if best is None:
        if refused:
            raise refused[0][1]
        raise Refuse('no column delimiter found')
    # A file refused under its own delimiter must never be read under another. Its
    # delimiter shows in the header line or, without one, in how evenly it splits lines.
    ours = header_cells(text, used)
    for delim, problem in refused:
        theirs = header_cells(text, delim)
        if (theirs and theirs >= ours) or (
                not theirs and not ours and (even_score(text, delim) >= even_score(text, used)
                                             or mostly_readable(text, delim, repair_quotes))):
            raise problem
    # A broken quote under the likely delimiter must not be read under an unlikely one.
    if refused and best_score < 1000 * max(1, text.count('\n') // 2):
        raise refused[0][1]
    return best, used


def header_words(value):
    return re.findall(r'[a-z]+', value.lower())


def column_kind(value):
    words = set(header_words(value))
    if 'date' in words or words == {'posted'}:
        return 'date'
    if words & {'number', 'no', 'id', 'reference', 'ref', 'card', 'routing', 'serial', 'zip', 'type'}:
        return 'id'
    if words & {'amount', 'amt', 'balance', 'bal', 'debit', 'debits', 'credit', 'credits', 'withdrawal', 'withdrawals',
                'deposit', 'deposits', 'fee', 'fees'}:
        return 'balance' if words & {'balance', 'bal'} else 'amount'
    if words & {'account', 'acct', 'check', 'slip'}:
        return 'id'
    if 'currency' in words:
        return 'currency'
    return 'text'


def find_header(records):
    for index, (fields, _) in enumerate(records):
        cells = [f.value.strip() for f in fields if f.value.strip()]
        # "Address 1" is a label; two digits together, or a leading digit or sign, is data.
        if len(cells) < 2 or any(re.search(r'\d\d|^\W*\d', cell) for cell in cells):
            continue
        kinds = [column_kind(c) for c in cells]
        known = [c for c in cells if header_words(c) and all(w in HEADER_WORDS for w in header_words(c))]
        if 'date' in kinds and ('amount' in kinds or 'balance' in kinds) and 2 * len(known) >= len(cells):
            return index
    return None


def header_cell(value, redactor):
    return re.sub(r'[^\W_]+|[\W_]',
                  lambda m: m.group(0) if m.group(0).lower() in HEADER_WORDS else redactor.tokens(m.group(0)),
                  value)


def rebuild_balances(rows, names, kinds, redactor):
    """If a running balance checks out, return {(row, column): new text}; otherwise {}.

    Rows with a blank balance (pending items) carry their amounts into the next one.
    """
    balances = [c for c, k in enumerate(kinds) if k == 'balance']

    def columns(words):
        return [c for c, n in enumerate(names) if kinds[c] == 'amount' and words & n]

    debit = columns({'debit', 'debits', 'withdrawal', 'withdrawals'})
    credit = columns({'credit', 'credits', 'deposit', 'deposits'})
    single = columns({'amount', 'amt'})
    if len(balances) != 1:
        return {}
    column = balances[0]
    if len(debit) == 1 and len(credit) == 1 and debit != credit:
        sides = [(debit[0], -1), (credit[0], 1)]
    elif len(single) == 1:
        sides = [(single[0], 0)]
    else:
        return {}

    entries = []  # (row, old amount, new amount, shown balance or None)
    for index, fields in rows:
        balance = None
        if fields[column].value.strip():
            balance = parse_amount(fields[column].value)
            if not balance:
                return {}
        was = now = 0
        for side, direction in sides:
            value = fields[side].value
            if not value.strip():
                continue
            parsed = parse_amount(value)
            if not parsed:
                return {}
            made = redactor.new_cents(parsed)
            was += direction * abs(parsed.cents) if direction else parsed.cents
            now += direction * abs(made) if direction else made
        entries.append((index, was, now, balance))

    for order in (entries, entries[::-1]):
        first = next((i for i, e in enumerate(order) if e[3]), None)
        if first is None or sum(1 for e in order if e[3]) < 2:
            return {}
        chain = order[first:]
        for sign in (1, -1):
            expected, good = chain[0][3].cents, True
            for _, was, _, shown in chain[1:]:
                expected += sign * was
                if shown:
                    if shown.cents != expected:
                        good = False
                        break
            if not good:
                continue
            template = chain[0][3]
            start = template.cents - sign * chain[0][1]
            opening = redactor.new_cents(parse_amount(format_like(template, abs(start))))
            opening = -abs(opening) if start < 0 else abs(opening)
            for _ in range(50):
                total, result, flipped = opening, {}, False
                for index, _, now, shown in chain:
                    total += sign * now
                    if shown:
                        result[(index, column)] = format_like(shown, total)
                        flipped = flipped or (shown.cents != 0 and (total < 0) != shown.negative)
                if not flipped:
                    break
                opening = redactor.fresh_cents(start)
            return result
    return {}


def redact_csv(text, redactor, repair_quotes=False):
    records, delim = split_csv(text, repair_quotes)
    repaired = sum(f.stray for fields, _ in records for f in fields)
    header = find_header(records)
    width = len(records[header][0]) if header is not None else 0
    names = [set(header_words(f.value)) for f in records[header][0]] if header is not None else []
    kinds = [column_kind(f.value) for f in records[header][0]] if header is not None else []
    # Table rows may carry extra blank fields (a trailing comma the header lacks).
    table = [(i, f) for i, (f, _) in enumerate(records)
             if header is not None and i > header and fits(f, width)]
    in_table = {i for i, _ in table}

    columns = {}
    for fields, _ in records:
        for c, field in enumerate(fields):
            columns.setdefault(c, []).append(field.value)
    styles = {c: style_for(v) for c, v in columns.items()}
    date_columns = [c for c, k in enumerate(kinds) if k == 'date'] or list(styles)
    file_style = Style(any(styles[c].dayfirst for c in date_columns if c in styles),
                       all(styles[c].padded for c in date_columns if c in styles))

    dated_rows = [(i, f) for i, f in table
                  if any(kinds[c] == 'date' and whole_date(f[c].value, redactor, file_style) for c in range(width))]
    rebuilt = rebuild_balances(dated_rows, names, kinds, redactor) if dated_rows else {}

    for index, (fields, _) in enumerate(records):
        if index == header:
            for field in fields:
                field.value = header_cell(field.value, redactor)
            continue
        style_of = [Style(file_style.dayfirst, styles[c].padded) for c in range(len(fields))]
        in_date = [index in in_table and c < width and kinds[c] == 'date' for c in range(len(fields))]
        dated = [whole_date(f.value, redactor, style_of[c], in_date[c]) for c, f in enumerate(fields)]
        row_year = next((d[1] for d in dated if d and d[1]), None)
        for c, field in enumerate(fields):
            kind = kinds[c] if index in in_table and c < width else None
            value = field.value
            # Above and below the table, and in name or place columns, keep no bank words.
            strict = (header is None or index not in in_table
                      or (c < width and bool(names[c] & IDENTITY_WORDS)))
            amount = parse_amount(value)
            if (index, c) in rebuilt:
                field.value = rebuilt[(index, c)]
            elif not value.strip():
                field.value = ''.join(map(safe_other, value))
            elif kind == 'id':
                # Type columns hold bank words, which tokens() keeps.
                # A type column says CR or DR; keep that.
                if not ('type' in names[c] and value.strip() in ('CR', 'DR')):
                    field.value = redactor.tokens(value, strict)
            elif dated[c]:
                field.value = dated[c][0]
            elif BARE_TIME.fullmatch(value):
                field.value = fixed_time(value)
            elif amount and (kind in ('amount', 'balance')
                             or (len(amount.fraction) == 2 and len(amount.whole) < 10)
                             or any(s in value for s in '$€£¥')):
                field.value = redactor.amount(amount)
            elif kind == 'currency' and value.strip() in CURRENCIES:
                pass
            elif not in_date[c] and MAYBE_ID.fullmatch(value):
                field.value = redactor.tokens(value, True)
            else:
                field.value = free_text(value, redactor, Style(file_style.dayfirst), row_year, strict)

    notes = []
    if repaired:
        notes.append('%d field(s) with a stray quote were kept as written' % repaired)
        uneven = 0 if header is None else sum(
            1 for i, (fields, _) in enumerate(records)
            if i > header and i not in in_table and (len(fields) > 1 or fields[0].value.strip()))
        if uneven:
            notes.append('%d row(s) do not have as many fields as the header' % uneven)
    if header is None:
        notes.append('no recognised header row: every row, including the first, was redacted')
    elif any(k == 'balance' for k in kinds) and not rebuilt:
        notes.append('running balance could not be verified: balances were scrambled independently')
    return ''.join(delim.join(f.render() for f in fields) + eol for fields, eol in records), notes


# ----- OFX / QFX / QBO -----
KNOWN_TAGS = frozenset('''
    OFX SIGNONMSGSRSV1 SIGNONMSGSRQV1 SONRS SONRQ STATUS CODE SEVERITY MESSAGE DTSERVER USERKEY TSKEYEXPIRE
    LANGUAGE DTPROFUP DTACCTUP FI ORG FID SESSCOOKIE ACCESSKEY USERID APPID APPVER DTCLIENT
    BANKMSGSRSV1 STMTTRNRS STMTENDTRNRS TRNUID CLTCOOKIE STMTRS CURDEF CURRATE CURSYM CURRENCY ORIGCURRENCY
    BANKACCTFROM BANKACCTTO BANKID BRANCHID ACCTID ACCTTYPE ACCTKEY CCACCTFROM CCACCTTO
    BANKTRANLIST BANKTRANLISTP DTSTART DTEND STMTTRN STMTTRNP TRNTYPE DTPOSTED DTUSER DTAVAIL TRNAMT FITID
    CORRECTFITID CORRECTACTION SRVRTID CHECKNUM REFNUM SIC PAYEEID NAME PAYEE ADDR1 ADDR2 ADDR3 CITY STATE
    POSTALCODE COUNTRY PHONE EXTDNAME MEMO IMAGEDATA INV401KSOURCE LEDGERBAL AVAILBAL BALAMT DTASOF
    BALLIST BAL DESC BALTYPE VALUE MKTGINFO CASHADVBALAMT INTRATE REWARDBAL BANKMSGSRQV1
    CREDITCARDMSGSRSV1 CCSTMTTRNRS CCSTMTRS CCSTMTENDTRNRS CREDITCARDMSGSRQV1
    SIGNUPMSGSRSV1 ACCTINFOTRNRS ACCTINFORS ACCTINFO BANKACCTINFO CCACCTINFO SUPTXDL XFERSRC XFERDEST SVCSTATUS
    INTU.BID INTU.USERID INTU.ORG
    INVSTMTMSGSRSV1 INVSTMTTRNRS INVSTMTRS INVACCTFROM BROKERID INVTRANLIST INVBANKTRAN SUBACCTFUND INVTRAN
    DTTRADE DTSETTLE BUYDEBT BUYMF BUYOPT BUYOTHER BUYSTOCK SELLDEBT SELLMF SELLOPT SELLOTHER SELLSTOCK INCOME
    REINVEST RETOFCAP SPLIT TRANSFER JRNLFUND JRNLSEC MARGININTEREST INVEXPENSE CLOSUREOPT INVBUY INVSELL BUYTYPE
    SELLTYPE INCOMETYPE SECID UNIQUEID UNIQUEIDTYPE UNITS UNITPRICE COMMISSION TAXES FEES LOAD TOTAL SUBACCTSEC
    INVPOSLIST POSMF POSSTOCK POSDEBT POSOPT POSOTHER INVPOS HELDINACCT POSTYPE MKTVAL DTPRICEASOF INVBAL
    AVAILCASH MARGINBALANCE SHORTBALANCE BUYPOWER SECLISTMSGSRSV1 SECLIST STOCKINFO MFINFO DEBTINFO OPTINFO
    OTHERINFO SECINFO SECNAME TICKER
'''.split())

ENUMS = {
    'TRNTYPE': set('CREDIT DEBIT INT DIV FEE SRVCHG DEP ATM POS XFER CHECK PAYMENT CASH DIRECTDEP DIRECTDEBIT REPEATPMT HOLD OTHER'.split()),
    'ACCTTYPE': {'CHECKING', 'SAVINGS', 'MONEYMRKT', 'CREDITLINE', 'CD'},
    'SEVERITY': {'INFO', 'WARN', 'ERROR'},
    'CURDEF': CURRENCIES,
    'CURSYM': CURRENCIES,
    'LANGUAGE': {'ENG', 'SPA', 'FRA', 'FRE'},
    'CORRECTACTION': {'REPLACE', 'DELETE'},
    'BALTYPE': {'DOLLAR', 'PERCENT', 'NUMBER'},
    'CODE': {'0', '1', '2000', '2003', '15500'},
    'UNIQUEIDTYPE': {'CUSIP', 'ISIN'},
    'BUYTYPE': {'BUY', 'BUYTOCOVER'},
    'SELLTYPE': {'SELL', 'SELLSHORT'},
    'INCOMETYPE': {'CGLONG', 'CGSHORT', 'DIV', 'INTEREST', 'MISC'},
    'SUBACCTSEC': {'CASH', 'MARGIN', 'SHORT', 'OTHER'},
    'SUBACCTFUND': {'CASH', 'MARGIN', 'SHORT', 'OTHER'},
    'POSTYPE': {'LONG', 'SHORT'},
    'HELDINACCT': {'CASH', 'MARGIN', 'SHORT', 'OTHER'},
}
AMOUNT_TAGS = {'TRNAMT', 'BALAMT', 'CASHADVBALAMT', 'UNITS', 'UNITPRICE', 'TOTAL', 'MKTVAL', 'AVAILCASH',
               'COMMISSION', 'FEES', 'TAXES', 'LOAD'}
TEXT_TAGS = {'NAME', 'MEMO', 'EXTDNAME', 'MESSAGE', 'DESC', 'MKTGINFO'}
STATEMENTS = {'STMTRS', 'CCSTMTRS'}

HEADER_KEYS = {
    'OFXHEADER': r'\d{3}', 'DATA': r'OFXSGML', 'VERSION': r'\d{3}', 'SECURITY': r'NONE|TYPE1',
    'ENCODING': r'USASCII|UTF-8|UNICODE', 'CHARSET': r'1252|ISO-8859-1|NONE|UTF-8',
    'COMPRESSION': r'NONE', 'OLDFILEUID': r'NONE', 'NEWFILEUID': r'NONE',
}
XML_DECL = re.compile(
    r'<\?xml version=(["\'])1\.\d\1(?: encoding=(["\'])[A-Za-z0-9\-]{1,20}\2)?'
    r'(?: standalone=(["\'])(?:yes|no)\3)? ?\?>', re.ASCII)
OFX_PI = re.compile(r'<\?OFX((?:\s+[A-Z]+=(["\'])[^"\'<>]*\2)*)\s*\?>', re.ASCII)
MARKUP = re.compile(
    r'(?P<comment><!--(?P<ctext>.*?)-->)|(?P<cdata><!\[CDATA\[(?P<dtext>.*?)\]\]>)|'
    r'(?P<tag><(?P<close>/?)(?P<name>[A-Za-z][A-Za-z0-9_.\-]*)(?P<attrs>(?:\s+[^<>]*?)?)(?P<self>\s*/?)>)', re.S)
OFX_DATE = re.compile(
    r'(?P<y>(?:19|20)\d\d)(?P<m>\d\d)(?P<d>\d\d)'
    r'(?P<rest>(?:\d{4}(?:\d\d(?:\.\d{1,3})?)?)?(?:\[[+\-]?\d{1,2}(?:\.\d{1,2})?(?::(?:GMT|UTC|EST|EDT|CST|CDT|MST|MDT|PST|PDT|AKST|AKDT|HST|CET|CEST|BST))?\])?)', re.ASCII)


class Node:
    """One piece of an OFX body: text, tag, comment or CDATA."""

    def __init__(self, kind, raw, **extra):
        self.kind, self.out = kind, raw
        self.__dict__.update(extra)


def lex_ofx(body):
    nodes, position, current = [], 0, None

    def text_node(raw):
        if '<!' in raw or '<?' in raw:
            raise Refuse('unterminated or unsupported markup')
        nodes.append(Node('text', raw, tag=current))

    for match in MARKUP.finditer(body):
        if match.start() > position:
            text_node(body[position:match.start()])
        position = match.end()
        if match.group('comment'):
            nodes.append(Node('comment', match.group(0), inner=match.group('ctext')))
        elif match.group('cdata'):
            nodes.append(Node('cdata', match.group(0), inner=match.group('dtext'), tag=current))
        else:
            name, closing = match.group('name'), bool(match.group('close'))
            nodes.append(Node('tag', match.group(0), name=name, closing=closing,
                              attrs=match.group('attrs'), end=match.group('self')))
            current = None if closing or match.group('self').strip() else name
    if position < len(body):
        text_node(body[position:])
    return nodes


def redact_header(head, redactor):
    out, position = [], 0
    pattern = re.compile(r'\s*(?:(?P<decl><\?xml[^<>]*\?>)|(?P<pi><\?OFX[^<>]*\?>)|(?P<key>[A-Z]+):[ \t]*(?P<value>\S*))')
    while True:
        match = pattern.match(head, position)
        if not match:
            break
        raw = match.group(0)
        if match.group('decl'):
            if not XML_DECL.fullmatch(match.group('decl')):
                raise Refuse('unrecognised XML declaration')
        elif match.group('pi'):
            inner = OFX_PI.fullmatch(match.group('pi'))
            if not inner:
                raise Refuse('unrecognised OFX processing instruction')

            def attribute(found):
                key, quote, value = found.groups()
                if key not in HEADER_KEYS:
                    raise Refuse('unrecognised header attribute')
                if not re.fullmatch(HEADER_KEYS[key], value):
                    value = redactor.tokens(value, True)
                return key + '=' + quote + value + quote

            start = match.start('pi') - match.start()
            raw = raw[:start] + re.sub(r'([A-Z]+)=(["\'])([^"\'<>]*)\2', attribute, match.group('pi'))
        else:
            key, value = match.group('key'), match.group('value')
            if key not in HEADER_KEYS or ':' in value or '<' in value:
                raise Refuse('unrecognised header line')
            if value and not re.fullmatch(HEADER_KEYS[key], value):
                raw = raw[:len(raw) - len(value)] + redactor.tokens(value, True)
        out.append(raw)
        position = match.end()
    if head[position:].strip():
        raise Refuse('unrecognised text before the OFX element')
    return ''.join(out) + head[position:]


def on_value(raw, function):
    """Apply function to a value: outer whitespace kept, entities decoded and re-escaped."""
    body = raw.strip()
    if not body:
        return raw
    start = raw.index(body)
    escaped = re.search(r'&(?:#\d+|#[xX][0-9a-fA-F]+|[A-Za-z]+);', body)
    if escaped:
        made = html.escape(function(html.unescape(body)), quote=False)
        made = made.encode('ascii', 'xmlcharrefreplace').decode()  # may not fit the file's charset
    else:
        made = function(body)
    return raw[:start] + made + raw[start + len(body):]


def ofx_value(tag, value, redactor):
    if tag in ENUMS and value in ENUMS[tag]:
        return value
    if tag and tag.startswith('DT'):
        match = OFX_DATE.fullmatch(value)
        if match:
            try:
                new = datetime.date(int(match['y']), int(match['m']), int(match['d'])) + redactor.offset
                # Noon in one zone: a daylight saving change would give away the shift.
                clock, bracket, zone = match['rest'].partition('[')
                if bracket:
                    zone = '[-5:EST]' if ':' in zone else '[-5]'
                return new.strftime('%Y%m%d') + '120000.000'[:len(clock)] + zone
            except (ValueError, OverflowError):
                pass
    if tag in AMOUNT_TAGS:
        amount = parse_amount(value)
        if amount:
            return redactor.amount(amount)
    if tag in TEXT_TAGS:
        return free_text(value, redactor, Style())
    return redactor.tokens(value, True)


def ofx_balances(nodes, redactor):
    """Set LEDGERBAL to a scrambled opening balance plus the new transactions."""
    statement, block = None, None
    for node in nodes:
        if node.kind == 'tag':
            if node.name in STATEMENTS:
                if node.closing and statement:
                    settle(statement, redactor)
                statement = None if node.closing else {'sum': 0, 'new': 0, 'ok': True, 'LEDGERBAL': None, 'AVAILBAL': None}
            elif node.name in ('LEDGERBAL', 'AVAILBAL'):
                block = None if node.closing else node.name
        elif node.kind == 'text' and statement and node.out.strip():
            amount = parse_amount(node.out.strip())
            if node.tag == 'TRNAMT':
                if amount:
                    statement['sum'] += amount.cents
                    statement['new'] += redactor.new_cents(amount)
                else:
                    statement['ok'] = False
            elif node.tag == 'BALAMT' and block and amount:
                statement[block] = (node, amount)


def settle(statement, redactor):
    if not statement['ok'] or not statement['LEDGERBAL']:
        return
    node, ledger = statement['LEDGERBAL']
    if ledger.cents == 0:
        return
    opening = ledger.cents - statement['sum']
    made = redactor.new_cents(parse_amount(format_like(ledger, abs(opening))))
    total = (-made if opening < 0 else made) + statement['new']
    node.balance = format_like(ledger, total)
    available = statement['AVAILBAL']
    if available and available[1].cents == ledger.cents:
        available[0].balance = format_like(available[1], total)


def redact_ofx(text, redactor):
    start = re.search(r'<OFX\s*>', text)
    if not start:
        raise Refuse('no OFX element found')
    if re.search(r'<!(?:DOCTYPE|ENTITY)', text, re.I):
        raise Refuse('document type and entity declarations are not supported')
    head = redact_header(text[:start.start()], redactor)
    nodes = lex_ofx(text[start.start():])
    ofx_balances(nodes, redactor)
    unknown = set()

    for node in nodes:
        if node.kind == 'comment':
            node.out = '<!--' + free_text(node.inner, redactor, Style(), strict=True) + '-->'
        elif node.kind == 'cdata':
            node.out = '<![CDATA[' + ofx_value(node.tag, node.inner, redactor) + ']]>'
        elif node.kind == 'tag':
            name = node.name
            if name not in KNOWN_TAGS:
                unknown.add(name)
                name = re.sub(r'[^\W_]+', lambda m: redactor.word(m.group(0), True), name)
            attrs = re.sub(r'[^\s="\'/]+', lambda m: redactor.tokens(m.group(0), True), node.attrs)
            node.out = '<' + ('/' if node.closing else '') + name + attrs + node.end + '>'
        elif hasattr(node, 'balance'):
            node.out = on_value(node.out, lambda _: node.balance)
        else:
            node.out = on_value(node.out, lambda v: ofx_value(node.tag, v, redactor))

    notes = []
    if unknown:
        notes.append('%d unrecognised tag name(s) were replaced with made-up names' % len(unknown))
    return head + ''.join(n.out for n in nodes), notes


# ----- files -----
def decode(data):
    if len(data) > MAX_BYTES:
        raise Refuse('larger than the 20 MB limit')
    for bom, encoding in ((codecs.BOM_UTF8, 'utf-8'), (codecs.BOM_UTF16_LE, 'utf-16-le'),
                          (codecs.BOM_UTF16_BE, 'utf-16-be')):
        if data.startswith(bom):
            candidates, body = [encoding], data[len(bom):]
            break
    else:
        bom, candidates, body = b'', ['utf-8', 'cp1252'], data
    for encoding in candidates:
        try:
            text = body.decode(encoding)
        except UnicodeDecodeError:
            continue
        if any(c < ' ' and c not in '\t\r\n' for c in text):
            break
        return text, bom, encoding
    raise Refuse('not readable as text (unknown encoding or binary data)')


def collect(inputs):
    files, skipped = [], 0
    for entry in inputs:
        if os.path.isdir(entry):
            for name in sorted(os.listdir(entry)):
                path = os.path.join(entry, name)
                if os.path.isfile(path) and name.lower().endswith(EXTENSIONS):
                    files.append(path)
                else:
                    skipped += 1
        elif os.path.isfile(entry):
            files.append(entry)
        else:
            raise Refuse('an input does not exist')
    return files, skipped


def risky(word):
    return len(word) >= 6 or (len(word) >= 4 and not word.isdigit())


def words_in(text):
    """Risky words of a text, read independently of the redaction code."""
    runs = ''.join(c.lower()[0] if is_word_char(c) else ' ' for c in html.unescape(text)).split()
    return {w for w in runs if risky(w)}


def public_words():
    """Words the output may legitimately share with an input."""
    listed = set(BANK_WORDS | HEADER_WORDS) | {c.lower() for c in CURRENCIES} | set(MONTHS) | {'sept'}
    kept = list(KNOWN_TAGS) + list(HEADER_KEYS) + [v for values in ENUMS.values() for v in values]
    kept += 'NONE UNICODE xml version encoding standalone CDATA OFXSGML USASCII TYPE1 8859 AKST AKDT CEST'.split()
    for item in kept:
        listed.update(item.lower().replace('.', ' ').replace('_', ' ').split())
    return listed


def date_shaped(word):
    """YYYYMMDD, optionally followed by a time: shifted dates may repeat another date."""
    if not (word.isdigit() and len(word) in (8, 12, 14)):
        return False
    try:
        datetime.datetime.strptime(word[:8], '%Y%m%d')
    except ValueError:
        return False
    return word[:2] in ('19', '20')


def avoid_set(sources):
    found = set()
    for _, data in sources:
        try:
            found |= words_in(decode(data)[0]) if not isinstance(data, Refuse) else set()
        except Refuse:
            pass
    return frozenset(w for w in found - public_words() if not date_shaped(w) and w.strip('x'))


def process(sources, rng, avoid, repair_quotes=False):
    """Redact all sources with one mapping. Returns (results, any output failed the scan)."""
    redactor = Redactor(rng, avoid)
    leaked = False
    results = []
    for extension, data in sources:
        try:
            if isinstance(data, Refuse):
                raise data
            text, bom, encoding = decode(data)
            if extension == '.csv':
                made, notes = redact_csv(text, redactor, repair_quotes=repair_quotes)
            elif extension in ('.ofx', '.qfx', '.qbo'):
                made, notes = redact_ofx(text, redactor)
            else:
                raise Refuse('not a .csv, .ofx, .qfx or .qbo file')
            if words_in(made) & avoid:
                leaked = True
                raise Refuse('the output still held a word from the inputs; please report this')
            results.append((bom + made.encode(encoding), notes, None))
        except Refuse as problem:
            results.append((None, [], str(problem)))
        except Exception as problem:  # never let a traceback quote file contents
            results.append((None, [], 'internal error (%s)' % type(problem).__name__))
    return results, leaked


class QuietParser(argparse.ArgumentParser):
    def error(self, message):
        self.print_usage(sys.stderr)
        sys.stderr.write('error: bad arguments\n')
        raise SystemExit(2)


CHECKLIST = '''
Check by eye before sharing (open every output file):
  - names, places, employers, account or card digits, emails, phone numbers
  - the header row and any lines above or below the table
  - bank words that are part of a real name (for example a business called "Direct Cash")
Still visible by design: word lengths and punctuation, how large amounts are (digit count),
signs, gaps between dates and how often a payee repeats. Dates are only shifted: month
lengths, weekends or holidays can give the shift away.'''


def main(argv=None, rng=None):
    parser = QuietParser(prog='redact.py', description='Redact CSV, OFX, QFX and QBO exports.')
    parser.add_argument('inputs', nargs='+', help='files or folders')
    parser.add_argument('-o', '--outdir', required=True, help='empty or new folder for the samples')
    parser.add_argument('--repair-quotes', action='store_true',
                        help='accept unescaped quotes inside quoted CSV fields and keep them as written')
    try:
        args = parser.parse_args(argv)
    except SystemExit as stop:
        return stop.code
    rng = rng or default_rng()
    try:
        files, skipped = collect(args.inputs)
        if not files:
            raise Refuse('no .csv, .ofx, .qfx or .qbo files found')
        if os.path.exists(args.outdir) and (not os.path.isdir(args.outdir) or os.listdir(args.outdir)):
            raise Refuse('the output folder already holds files (or is not a folder)')
        sources = []
        for path in files:
            try:
                with open(path, 'rb') as handle:
                    data = handle.read(MAX_BYTES + 1)
            except OSError:
                data = Refuse('could not be read')
            sources.append((os.path.splitext(path)[1].lower(), data))

        avoid = avoid_set(sources)
        for _ in range(3):  # a chance repeat of an original goes away on another draw
            results, leaked = process(sources, rng, avoid, repair_quotes=args.repair_quotes)
            if not leaked:
                break

        os.makedirs(args.outdir, exist_ok=True)
        failed = 0
        for number, ((extension, _), (data, notes, problem)) in enumerate(zip(sources, results), 1):
            label = 'input %d of %d (%s)' % (number, len(sources), extension if extension in EXTENSIONS else 'other')
            if problem:
                failed += 1
                print('%s: refused, nothing written: %s' % (label, problem))
                continue
            name = 'sample-%02d%s' % (number, extension)
            with open(os.path.join(args.outdir, name), 'xb') as handle:
                handle.write(data)
            print('%s -> %s' % (label, name))
            for note in notes:
                print('  note: ' + note)
    except Refuse as problem:
        print('refused: %s' % problem, file=sys.stderr)
        return 2
    except OSError:
        print('error: could not read the inputs or write the output', file=sys.stderr)
        return 2
    if skipped:
        print('%d other item(s) in the folder(s) were skipped' % skipped)
    print('Inputs are numbered in the order given; folders are listed by name.')
    print(CHECKLIST)
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main())