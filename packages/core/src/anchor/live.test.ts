import { describe, expect, test } from 'vitest';
import { agree, mask } from './live';

describe('mask', () => {
  test('each number is one "0", with am, pm or a time unit after it', () => {
    expect(mask('08:07:28pm').t).toBe('0:0:0');
    expect(mask('10:07 a.m. Tokyo').t).toBe('0:0 Tokyo');
    expect(mask('$1,234.50 and $9.99').t).toBe('$0 and $0');
    expect(mask('3 minutes ago').t).toBe('0 ago');
    expect(mask('1 hour ago').t).toBe('0 ago');
    expect(mask('5h ago, 2d left').t).toBe('0 ago, 0 left');
    // A word that only starts like a unit stays.
    expect(mask('3 amazing moments').t).toBe('0 amazing moments');
    expect(mask('Score 3 - 1').t).toBe('Score 0 - 0');
    expect(mask('no numbers').t).toBe('no numbers');
  });

  test('each masked character knows where it came from', () => {
    const s = 'a 12:30pm b';
    const m = mask(s);
    expect(m.t).toBe('a 0:0 b');
    expect(m.at.length).toBe(m.t.length + 1);
    expect(s.slice(m.at[2]!, m.at[5]!)).toBe('12:30pm');
    expect(m.at[m.t.length]).toBe(s.length);
  });
});

describe('agree', () => {
  test('a whole saved side must be all of the row', () => {
    expect(agree('Pear ', true, 'Pear ', true, true)).toBe(2);
    expect(agree('Total: ', true, 'Sub Total: ', true, true)).toBe(-1);
    expect(agree('Big Pear ', true, 'Pear ', true, true)).toBe(-1);
  });

  test('a cut saved side must be the end of the row before, the start of the row after', () => {
    const saved = 'ssachusetts, United States now: ';
    expect(agree('Time in Boston, Massachusetts, United States now: ', true, saved, false, true)).toBe(2);
    expect(agree('Time in Paris, France now: ', true, saved, false, true)).toBe(-1);
    expect(
      agree(' Friday, December 4, 2026 Interna', false, ' Thursday, December 3, 2026 Inte', false, false),
    ).toBe(-1);
  });

  test('numbers do not count', () => {
    expect(agree('Score 4 to ', true, 'Score 3 to ', true, true)).toBe(2);
  });

  test('a short row agrees as far as it reaches, cut at a space', () => {
    expect(agree('Pear ', true, 'Apple $1.20 Pear ', false, true)).toBe(1);
    // "Total" is the end of "Sub Total" but not at a space.
    expect(agree('Total: ', true, 'x $3 SubTotal: ', false, true)).toBe(-1);
  });

  test('a side without words tells nothing', () => {
    expect(agree('', true, ': ', false, true)).toBe(0);
    expect(agree('$', true, '12 $', false, true)).toBe(0);
  });
});
