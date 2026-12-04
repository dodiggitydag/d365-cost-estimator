// Decides whether the committed estimator.html is a build of the current source.
//
// Two builds of the same source are byte-identical except for the build date in the
// footer (`__BUILD_DATE__` in vite.config.ts), so the date has to be taken out of the
// comparison. Finding it by pattern would not do: the bundle is full of other dates
// (every catalog entry's `asOf`), and a price refresh that changed only one of those
// must still read as "stale". Instead `npm run verify` builds with a placeholder where
// the date goes; the placeholder marks the exact position, and only there may the
// committed file hold a date instead.

/** What the verify build embeds as its build date. Must not occur anywhere in the app. */
export const BUILD_DATE_PLACEHOLDER = '@@estimator-build-date@@';

const DATE = /^\d{4}-\d{2}-\d{2}/;

// A Windows checkout can hold index.html with CRLF, and Vite copies those line ends
// into its output, while the committed file is normalized to LF by .gitattributes.
const lf = (text) => text.replace(/\r\n/g, '\n');

/** Where two strings first differ, with a little of each side for the message. */
function firstDifference(a, b) {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const show = (s) => JSON.stringify(s.slice(Math.max(0, i - 40), i + 40));
  return `first difference at character ${i}:\n  estimator.html: ${show(a)}\n  fresh build:    ${show(b)}`;
}

/**
 * Compare the committed file with a fresh build made with BUILD_DATE_PLACEHOLDER.
 *
 * Same build: every character matches, except that where the fresh build has the
 * placeholder the committed file has one date (the same one each time), or the
 * placeholder itself. Line endings are ignored.
 *
 * @param {string} committed text of ./estimator.html
 * @param {string} fresh text of the fresh build
 * @returns {{ same: true, builtOn: string | null } | { same: false, reason: string }}
 */
export function compareBuilds(committed, fresh) {
  const mine = lf(committed);
  const parts = lf(fresh).split(BUILD_DATE_PLACEHOLDER);
  const different = (builtOn) => ({
    same: false,
    // Shown against the fresh build as it would read with the committed file's date.
    reason: firstDifference(mine, parts.join(builtOn ?? BUILD_DATE_PLACEHOLDER)),
  });

  let pos = 0;
  let builtOn = null;
  for (let i = 0; i < parts.length; i++) {
    if (!mine.startsWith(parts[i], pos)) return different(builtOn);
    pos += parts[i].length;
    if (i === parts.length - 1) break;

    if (mine.startsWith(BUILD_DATE_PLACEHOLDER, pos)) {
      pos += BUILD_DATE_PLACEHOLDER.length;
      continue;
    }
    const date = DATE.exec(mine.slice(pos, pos + 10))?.[0];
    if (!date || (builtOn && date !== builtOn)) return different(builtOn);
    builtOn = date;
    pos += date.length;
  }
  return pos === mine.length ? { same: true, builtOn } : different(builtOn);
}
