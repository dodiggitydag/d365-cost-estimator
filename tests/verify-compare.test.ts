import { describe, expect, it } from 'vitest';
import { BUILD_DATE_PLACEHOLDER, compareBuilds } from '../scripts/build-compare.mjs';

// The comparison behind `npm run verify` (scripts/build-compare.mjs): is the committed
// estimator.html a build of the current source? A stand-in for the real 1.9 MB file,
// with the two kinds of date it carries: the build date in the footer, and catalog
// `asOf` dates that only look like it.
const page = (builtOn: string, asOf = '2026-09-01') =>
  `<!doctype html>\n<script>const prices=[{id:"license.erpFull",value:210,asOf:"${asOf}"}];` +
  `footer(["Open source (MIT) · built ","${builtOn}"," · prices are cited per line"])</script>\n`;

const fresh = page(BUILD_DATE_PLACEHOLDER);

describe('compareBuilds', () => {
  it('same content, different build date → the same build', () => {
    expect(compareBuilds(page('2026-11-30'), fresh)).toEqual({ same: true, builtOn: '2026-11-30' });
    expect(compareBuilds(page('2019-01-01'), fresh)).toEqual({ same: true, builtOn: '2019-01-01' });
  });

  it('a fresh build compared with itself is the same build', () => {
    expect(compareBuilds(fresh, fresh)).toEqual({ same: true, builtOn: null });
  });

  it('line endings are not a difference', () => {
    expect(compareBuilds(page('2026-11-30').replace(/\n/g, '\r\n'), fresh).same).toBe(true);
    expect(compareBuilds(page('2026-11-30'), fresh.replace(/\n/g, '\r\n')).same).toBe(true);
  });

  it('any other difference → not the same build', () => {
    const committed = page('2026-11-30');
    const changed = [
      committed.replace('value:210', 'value:215'),
      committed.replace('cited per line', 'cited per line.'),
      committed + '<!-- trailing -->',
      committed.slice(0, -10),
      '',
    ];
    for (const text of changed) {
      const result = compareBuilds(text, fresh);
      expect(result.same, text.slice(-60)).toBe(false);
    }
  });

  it('a date that is not the build date still counts', () => {
    // The reason the build date is located by placeholder and not by pattern: a price
    // refresh that only re-dates a catalog entry must leave the committed file stale.
    const result = compareBuilds(page('2026-11-30', '2026-12-01'), fresh);
    expect(result.same).toBe(false);
    expect(!result.same && result.reason).toContain('2026-12-01');
  });

  it('the build-date slot must hold a date', () => {
    expect(compareBuilds(page('yesterday!!'), fresh).same).toBe(false);
    expect(compareBuilds(page('2026-11-3'), fresh).same).toBe(false);
    expect(compareBuilds(page(''), fresh).same).toBe(false);
  });

  it('a build that embeds its date twice must carry one date', () => {
    const twice = (a: string, b: string) => `built ${a} | ${page(b)}`;
    const freshTwice = twice(BUILD_DATE_PLACEHOLDER, BUILD_DATE_PLACEHOLDER);
    expect(compareBuilds(twice('2026-11-30', '2026-11-30'), freshTwice).same).toBe(true);
    expect(compareBuilds(twice('2026-11-30', '2026-12-01'), freshTwice).same).toBe(false);
  });

  it('with no placeholder in the fresh build, only identical text passes', () => {
    const dated = page('2026-11-30');
    expect(compareBuilds(dated, dated)).toEqual({ same: true, builtOn: null });
    expect(compareBuilds(dated, page('2026-12-01')).same).toBe(false);
  });

  it('says where the files part ways', () => {
    const result = compareBuilds(page('2026-11-30').replace('value:210', 'value:215'), fresh);
    expect(!result.same && result.reason).toMatch(/first difference at character \d+/);
    expect(!result.same && result.reason).toContain('value:215');
    expect(!result.same && result.reason).toContain('value:210');
  });
});
