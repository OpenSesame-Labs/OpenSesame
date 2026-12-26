/**
 * Synthetic scan-to-fill specimens. No personal data.
 *
 * Passport MRZ is the vault-core generator for seed 7 at 2020-06-15
 * (`generateItemFormat("passport", { random: new Random(bytes), now })`),
 * rendered as OCR text. Both lines are 44 characters:
 *
 *   P<GBRSPECIMEN<<TEST<<<<<<<<<<<<<<<<<<<<<<<<<
 *
 * TD3 stores surname<<given, so this specimen is surname SPECIMEN and
 * given name TEST. The preview Name is given then surname.
 *   FHAZDM5DW8GBR9001011<2506159<<<<<<<<<<<<<<08
 *
 * The driving-licence barcode is the PDF417 specimen in
 * `pdf417-aamva.test.ts` (DAQ T12345678, DAC JANE, DAD Q, DCS PUBLIC).
 * The card image is the text the card mapper already accepts:
 *
 *   JANE Q PUBLIC
 *   4242 4242 4242 4242
 *   VALID THRU 12/28
 *   CVV 123
 */

/** @typedef {{ label?: string, role?: string, name?: string, selector?: string, value: string }} FieldExpect */

/** @type {readonly { kind: string, route: string, fixture: string, readyLabel: string, preview: FieldExpect[], applied: FieldExpect[] }[]} */
export const SCAN_CASES = [
  {
    kind: "passport",
    route: "/vault/new/passport",
    fixture: "passport-mrz.png",
    readyLabel: "Issuing country",
    preview: [
      { label: "Issuing country", value: "GBR" },
      { label: "Passport number", value: "FHAZDM5DW" },
      { label: "Type", value: "ordinary" },
      { label: "Expires", value: "2025-06-15" },
      { label: "Name", value: "TEST SPECIMEN" },
      { label: "Nationality", value: "GBR" },
      { label: "Date of birth", value: "1990-01-01" },
    ],
    applied: [
      { label: "Issuing country", value: "GBR" },
      { label: "Passport number", value: "FHAZDM5DW" },
      { selector: "#documentType", value: "ordinary" },
      { label: "Expires", value: "2025-06-15" },
      { label: "First", value: "TEST" },
      { label: "Middle", value: "" },
      { label: "Last", value: "SPECIMEN" },
      { label: "Nationality", value: "GBR" },
      { label: "Date of birth", value: "1990-01-01" },
    ],
  },
  {
    kind: "drivers-license",
    route: "/vault/new/drivers-license",
    fixture: "aamva-barcode.png",
    readyLabel: "Licence number",
    preview: [
      { label: "Licence number", value: "T12345678" },
      { label: "Issuing country", value: "US" },
      { label: "Issuing state or province", value: "VA" },
      { label: "Issued", value: "2020-02-01" },
      { label: "Expires", value: "2030-02-01" },
      { label: "Vehicle categories", value: "C\nM" },
      { label: "Restrictions", value: "B" },
      { label: "First", value: "JANE" },
      { label: "Middle", value: "Q" },
      { label: "Last", value: "PUBLIC" },
      { label: "Date of birth", value: "1990-02-01" },
      { label: "Street", value: "100 MAIN STREET" },
      { label: "Street 2", value: "APT 2" },
      { label: "City", value: "SPRINGFIELD" },
      { label: "State", value: "VA" },
      { label: "Postal code", value: "22150" },
      { label: "Country", value: "US" },
    ],
    applied: [
      { label: "Licence number", value: "T12345678" },
      { label: "Issuing country", value: "US" },
      { label: "Issuing state or province", value: "VA" },
      { label: "Issued", value: "2020-02-01" },
      { label: "Expires", value: "2030-02-01" },
      { role: "textbox", name: "Vehicle categories 1", value: "C" },
      { role: "textbox", name: "Vehicle categories 2", value: "M" },
      { label: "Restrictions", value: "B" },
      { label: "First", value: "JANE" },
      { label: "Middle", value: "Q" },
      { label: "Last", value: "PUBLIC" },
      { label: "Date of birth", value: "1990-02-01" },
      { label: "Street", value: "100 MAIN STREET" },
      { label: "Street 2", value: "APT 2" },
      { label: "City", value: "SPRINGFIELD" },
      { label: "State or province", value: "VA" },
      { label: "Postal code", value: "22150" },
      { label: "Country", value: "US" },
    ],
  },
  {
    kind: "card",
    route: "/vault/new/card",
    fixture: "card-sample.png",
    readyLabel: "Cardholder",
    preview: [
      { label: "Cardholder", value: "Jane Q Public" },
      { label: "Brand", value: "Visa" },
      { label: "Number", value: "4242424242424242" },
      { label: "Expiry month", value: "12" },
      { label: "Expiry year", value: "2028" },
      { label: "Security code", value: "123" },
    ],
    applied: [
      { selector: "#cardholder", value: "Jane Q Public" },
      { selector: "#brand", value: "Visa" },
      { selector: "#number", value: "4242 4242 4242 4242" },
      { selector: "#exp", value: "12" },
      { label: "Expiry year", value: "2028" },
      { label: "Security code (optional)", value: "123" },
    ],
  },
];
