# ADR 0234 — Scan to fill reads a passport or ID card zone on the device

- **Status:** Withdrawn
- **Date:** 2026-12-26, withdrawn 2026-12-27
- **Why withdrawn:** The readers put the app over its size limits. The owner kept
  the limits, so scan to fill was removed the day after it landed: the capability,
  the text reader and its model, and the packages. The rest of this record describes what was
  built, for whoever proposes it again.
- **Deciders:** OpenSesame maintainers
- **Relates to:** [ADR 0233](0233-scan-to-fill-reads-a-licence-barcode-on-device.md)
  (the first slice and its barcode reader),
  [ADR 0130](0130-operator-controlled-capability-composition.md),
  [ADR 0149](0149-nothing-stored-in-the-clear.md),
  [ADR 0008](0008-better-auth-oidc-provider.md) (prefer a mature library)

## Context

ADR 0233 added `vault.scan-fill` for driving licences. Passports and most
identity cards have no barcode a phone can read. Instead they carry a
machine-readable zone (MRZ, ICAO Doc 9303): two lines of 44 characters on a
passport's photo page (TD3), three lines of 30 on an ID card (TD1), in the
letters, digits and `<` of the OCR-B font, with check digits over the
number, the dates and the whole zone. Reading it needs optical character
recognition. The vault already parses both layouts
(`vault-core/item-formats/passport-format.ts` and
`identity-document-format.ts`) for pasted text.

## Decision

1. **The same capability, the same key.** On a new passport or identity
   document draft, `vault.scan-fill` draws a scan key (*Scan the passport
   photo page*, *Scan the back of the ID card*) that works as the licence key
   does: a photo is picked or taken, read on the device, and the fields fill
   the draft, which stays a draft until it is saved. With the capability off
   nothing is drawn or downloaded.
2. **Recognition is `tesseract.js`**, Tesseract's LSTM engine compiled to
   WebAssembly, with the integer English model from `@tesseract.js-data/eng`
   restricted to the MRZ alphabet. It is its own lazy chunk
   (`scan-fill-ocr`), so a licence scan never downloads it.
3. **Every file is ours, and nothing is kept.** The library defaults to a
   public CDN for its worker, its core and its model, to a `blob:` worker,
   and to caching the model in IndexedDB. We pass the worker script and the
   SIMD LSTM core as same-origin files from this build, start the worker
   from that script (no blob URL), hand the model over as bytes read from
   this origin (so no model URL is ever built), and set `cacheMethod: "none"`.
   A path that would leave the origin is refused before the worker starts.
   The worker is ended after each read, and a test fails if the source names
   a CDN or drops either setting.
4. **The vault's own parsers decide.** Recognized lines are folded to the MRZ
   alphabet, the usual confusions are repaired only where the layout allows
   one kind of character (`O` for `0` in a date, `0` for `O` in a country),
   and the result must pass the parser's check digits. A misread is refused,
   not guessed. Countries become their two-letter codes, and the holder's
   name is split where the zone splits surname from given names.
5. **Large photos are refused or scaled.** As in ADR 0233, a picture whose
   header does not prove it is within 16 million pixels is not read; one
   wider than 2,000 pixels is scaled down before recognition.

Reading the parsers for this slice found that the TD1 composite check digit
left out the card's optional data (line 1, positions 16 to 30). Real cards
that carry data there failed to parse; the composite now covers it, as ICAO
9303 part 5 specifies.

## Dependency review

- **`tesseract.js` 7.0.0.** Apache-2.0; four maintainers, the project's
  long-standing ones. Published 2025-12-15, past the seven-day cooldown, and
  the current release. Its runtime dependencies are `tesseract.js-core`,
  `regenerator-runtime`, `wasm-feature-detect`, `idb-keyval`, `bmp-js`,
  `is-url`, `zlibjs` and `node-fetch` (with its `whatwg-url` chain, used only
  under Node). Its one install script is `opencollective-postinstall`, which
  prints a donation message and makes no network call; `.npmrc` sets
  `ignore-scripts`, so it does not run. Its network use is the three CDN
  defaults point 3 replaces, and the model cache point 3 turns off.
- **`tesseract.js-core` 7.0.0.** Apache-2.0, from the same maintainers, and
  the version `tesseract.js` 7.0.0 requires (the package's `latest` tag still
  names 6.1.2). Two files ship: a script of about 90 KiB and its WebAssembly,
  about 2.7 MiB. The package's one-file form carries that WebAssembly as text
  in 3.8 MiB of JavaScript, so the build (`ocrCore` in `code-splitting.mjs`)
  writes the two apart instead. Browsers without WebAssembly SIMD
  cannot run it and get the key's "could not start" sentence.
- **`@tesseract.js-data/eng` 1.0.0.** MIT. One file ships:
  `4.0.0_best_int/eng.traineddata.gz`, about 2.8 MiB.
- `npm audit` reports no advisory against any of them.
- **Alternatives.** Nothing in the tree recognizes text. The browser's
  `TextDetector` is behind a flag in one engine. A server-side or hosted OCR
  service would send a passport off the device. Writing an MRZ-only
  recognizer would be NIH code for a solved problem; Tesseract is the
  reference open-source engine.

## Consequences

- A person can fill a passport or ID card from one photo, offline, after
  about 5.7 MiB of recognizer files load the first time a zone is read.
- The full profiles carry one more lazy chunk and four static files; the
  hardened profiles exclude the capability and are unchanged.
- Recognition on a phone takes seconds. The key says *Reading…* and keeps
  focus while it runs.
- Field guesses from the rest of a document's text (issuing authority, place
  of birth) are a later slice and are not read here.

## Amendment: printed card and bank text (2026-12-26)

The same recognizer, with no alphabet limit, now reads the printed text on
the front of a payment card and on a bank statement or cheque. No new
dependency is added. Every number is checked before it fills: a card
number must pass its Luhn check and name a brand, an IBAN and an ABA
routing number must pass their checksums, and a security code fills only
when it is labelled and has the brand's length. Names (cardholder, bank,
account holder) are guesses the person checks before saving, and a bank's
name alone fills nothing. As before, the photo is read on the device and
is neither uploaded nor stored.
