// Types for build-compare.mjs, which stays plain JavaScript so that `node
// scripts/verify.mjs` runs without a TypeScript loader. The tests import it.

export declare const BUILD_DATE_PLACEHOLDER: string;

export declare function compareBuilds(
  committed: string,
  fresh: string,
): { same: true; builtOn: string | null } | { same: false; reason: string };
