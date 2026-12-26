/**
 * The debt ledger of tutorial coverage (ADR 0163 §6).
 *
 * Every control a guide can point at (`target:<id>`) and every key the keymap
 * binds (`key:<command id>`) is taught by a tutorial, or it is named here with
 * the reason it is not. \`coverage.test.ts\` fails on a control with neither, on
 * an entry that a tutorial now covers, and on an entry whose control is gone,
 * so this list only falls: teaching a control means deleting its line.
 *
 * A reason says what is missing. It is never a way to leave a control out:
 * "not worth a tutorial" is not a reason.
 */
export const COVERAGE_EXEMPT = {
  "target:item.credentials.references":
    "only an item with a stored secret field draws the template key, and a generated password is produced, never stored, so a tour that opens the first item may find none; no tutorial can promise it is reachable with Next alone",
  "target:item.credentials.compare":
    "only a login with a typed password draws the Compare key, and only once its update editor is open in Enter mode; the generic item route may select another kind and the tutorial context has no predicate for either. The item references tutorial teaches the conditional action without promising a reachable key",

  "target:identity.org-signin":
    "sits in the Organizations tab, which a URL query selects, so a guide cannot navigate there; it also needs an owner with a session on a remote Identity API, so it cannot be reached with Next alone",
  "target:editor.password-options":
    "the first-password walk generates from the password field and never opens Password options, and no other tour points at the options key, so Next cannot be promised to land on it",
  "target:editor.password-options-open":
    "this marker is present only while Password options are open; the first-password walk never opens them, and no tour waits on the open state",
  "target:editor.pepper-options":
    "pepper stays at the product default during the first-password walk, and no tour points at the pepper choice, so Next cannot be promised to reach it",
  "target:editor.generate-password":
    "the first-password walk finishes from the password field when it is left or a password is generated, and no tour points at the generate key, so Next cannot be promised to land on it",
} as const satisfies Readonly<Record<string, string>>;
