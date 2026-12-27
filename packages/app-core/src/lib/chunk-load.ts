/**
 * A lazy chunk that cannot be fetched.
 *
 * A tab left open across a deploy still names the hashed files of the build it
 * loaded, and the host has since replaced them: the next `import()` of one that
 * was not fetched yet answers 404, and the browser says so in its own words.
 * Those words name a URL and no remedy, so a failure that is really "this page
 * is out of date" is told as that.
 */

/** Chrome, Firefox and Safari each phrase the same failure their own way. */
const CHUNK_LOAD_FAILURE =
  /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Loading (?:CSS )?chunk \S+ failed|Unable to preload CSS/iu;

/** What the person is told: the page, not their file or their key, is what failed. */
export const STALE_BUILD =
  "This page is out of date, so part of it could not load. Reload it, then try again.";

/** Told while a vault is open, or something is half typed: nothing is lost by waiting. */
export const PART_MISSING =
  "Part of this page did not load. Check your connection, then try again.";

/** The file is gone for good, and loading the page again costs something here. */
export const STALE_WHILE_OPEN =
  "This page is out of date, so part of it could not load. Loading it again locks your vault. What you saved stays.";
export const STALE_WHILE_GUEST =
  "This page is out of date, so part of it could not load. Loading it again erases this temporary vault, so keep it first if you need it.";

/** Whether `caught` is a browser's refusal to fetch a lazily loaded chunk. */
export function isChunkLoadFailure<Thrown>(caught: Thrown): boolean {
  return caught instanceof Error && CHUNK_LOAD_FAILURE.test(caught.message);
}
