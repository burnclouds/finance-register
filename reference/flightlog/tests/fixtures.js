// Invented data only.
import { emptyBook, newFlight } from '../app/js/model.js';

const UPDATED = '2026-01-01T00:00:00.000Z';

export function flight(overrides = {}) {
  return newFlight({
    updated: UPDATED, date: '2026-01-01', aircraftId: 'ac:N1TEST', from: 'AAA', to: 'AAA', ...overrides,
  });
}

function aircraft(tail, category) {
  return {
    id: `ac:${tail}`, updated: UPDATED, tail, model: 'Testplane', category,
    rg: false, hp: false, tw: false, annualDate: '', ifrCertDate: '',
  };
}

function airport(code, lat) {
  return { id: `ap:${code}`, updated: UPDATED, code, name: `${code} Field`, state: 'OH', lat, lon: -84.0, aliases: [] };
}

export function book(overrides = {}) {
  return {
    ...emptyBook(),
    bookId: 'book-test',
    aircraft: [aircraft('N1TEST', 'SEL'), aircraft('N2TEST', 'MEL'), aircraft('SIM1', 'SIM')],
    airports: [airport('AAA', 39.0), airport('BBB', 40.0), airport('CCC', 39.8)],
    ...overrides,
  };
}
