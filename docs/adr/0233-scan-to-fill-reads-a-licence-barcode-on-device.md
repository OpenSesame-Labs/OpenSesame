# ADR 0233 — Scan to fill reads a licence barcode on the device

- **Status:** Withdrawn
- **Date:** 2026-12-26, withdrawn 2026-12-27
- **Why withdrawn:** The readers put the app over its size limits. The owner kept
  the limits, so scan to fill was removed the day after it landed: the capability,
  the barcode reader, and the packages. The rest of this record describes what was
  built, for whoever proposes it again.
- **Deciders:** OpenSesame maintainers
- **Relates to:** [ADR 0130](0130-operator-controlled-capability-composition.md)
  (an optional, consented capability), [ADR 0165](0165-item-type-packs-on-demand.md)
  (the driving-licence pack), [ADR 0149](0149-nothing-stored-in-the-clear.md),
  [ADR 0158](0158-settings-rows-act-or-are-absent.md),
  [ADR 0163](0163-tutorial-mode.md), [ADR 0008](0008-better-auth-oidc-provider.md)
  (prefer a mature library)

## Context

Typing a driving licence into the vault is slow and error-prone: a long
number, three dates, a name and an address. Every North American licence
already carries those fields in machine-readable form, in the PDF417 barcode
on its back (the AAMVA DL/ID card design standard). A phone can photograph it.

A draft pull request (#3129) proposed scan to fill as one change: on-device
OCR with `tesseract.js`, passport and ID machine-readable zones, heuristics
that guess fields from recognized text, a 1,800-line guard that patched
`fetch` and `Worker` while a scan ran, and the barcode reader. It was too
large to review as one piece, and it added more files than the repository's
size gate allows. It is being taken over in slices. This record covers the
first slice, and the one dependency it adds.

## Decision

1. **`vault.scan-fill` is an optional capability**, off unless a plan approves
   it and the person turns it on (Settings › Features › Scan to fill). It
   contributes one `item-draft-assist`: on a **new driving-licence draft**, a
   key labelled *Scan the licence barcode*. With the capability off, the
   editor draws nothing new and no scan code is downloaded.
2. **The picture is read on the device and kept only for the read.** The key
   opens the file picker (on a phone, `capture="environment"` offers the rear
   camera). The picture is decoded in memory; it is not uploaded, stored, or
   written to the draft. The fields it holds fill the draft, which stays a
   draft until the person saves it, and the sentence beside the key says how
   many fields were filled and to check them.
3. **The barcode reader is `zxing-wasm`**, the ZXing C++ reader compiled to
   WebAssembly. It is imported only when a picture is read and lives in the
   capability's own chunk (`scan-fill-barcode`). Its WebAssembly is the copy
   bundled with this build. The
   library's default is to fetch it from a public CDN; we hand it the bytes
   instead, so its `locateFile` is never asked, and a test fails if the source
   names a CDN. A URL that would leave the origin is refused before any fetch.
4. **The parser is ours and small.** AAMVA payloads are plain text with a
   fixed header; `lib/vault/scan-fill/aamva.ts` reads the DL or ID subfile,
   falls back to scanning for the elements when a directory offset is wrong,
   maps the elements to the driving-licence pack's fields, and takes the
   issuing jurisdiction from the issuer identification number (DAJ is the
   holder's address state, which can differ).
   Impossible dates are dropped rather than guessed.
5. **Large frames are refused.** A PNG or JPEG whose header declares more than
   16 million pixels is not decoded, and an image whose size cannot be proved
   from its header never reaches the WebAssembly reader as raw bytes.

## Dependency review: `zxing-wasm` 3.1.9

- **What it is.** MIT-licensed; one maintainer (`sec-ant`), who has published
  every release. 3.1.9 was published on 2026-12-11, past the seven-day
  cooldown.
- **What it pulls in.** One dependency, `@types/emscripten` (types only). No
  install script. The reader's WebAssembly is about 944 KiB.
- **What it can reach.** Its only network use is fetching its own
  WebAssembly, which point 3 replaces with bytes we supply. It does not read
  storage, cookies or the DOM beyond the image it is given.
- **Alternatives.** Nothing in the tree reads barcodes (`packages/qr` only
  encodes). The browser `BarcodeDetector` API is not available in every
  browser this app supports (Firefox has none). `@zxing/library`, the
  JavaScript port, is in maintenance mode. `zxing-wasm` is a maintained build
  of the reference C++ implementation.

## Consequences

- A person can fill a new licence from one photo, offline.
- The full profiles carry one more lazy chunk and the reader's WebAssembly;
  the hardened profiles exclude the capability and are unchanged.
- Later slices (OCR, machine-readable zones, field heuristics) each need
  their own review. `tesseract.js` declares an install script (it prints a
  donation message and makes no network call), so it needs that review
  before it is added; [ADR 0234](0234-scan-to-fill-reads-a-travel-document-zone-on-device.md)
  is that review. A scan-time
  network guard should rely on the Content Security Policy and same-origin
  assets rather than patching globals.
- Other surfaces (the Client CLI and MCP servers) do not scan yet. The parser
  runs under Node as it is; the reader needs its WebAssembly served from the
  page's own origin, so such a surface has to supply those bytes.
