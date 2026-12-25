/** A login item's website rule: the URI and how it is matched. */
export type UriMatch =
  "domain" | "host" | "exact" | "never" | "wildcard" | "regex";
export type LoginUri = {
  /** Stable across edits so rows retain identity. */
  id: string;
  uri: string;
  match: UriMatch;
};

/** The first website row the person entered, for naming and labels. */
export function accountPrimarySite(uris: readonly LoginUri[]): string {
  for (const entry of uris) {
    const trimmed = entry.uri.trim();
    if (trimmed) return trimmed;
  }
  return "";
}
