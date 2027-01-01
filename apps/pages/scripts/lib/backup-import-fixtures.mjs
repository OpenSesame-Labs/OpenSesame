/** Synthetic exports in the vendors' documented portable file shapes. */
const protonZip =
  "UEsDBBQAAAAIAAAATl0vQ9jAkgAAANQAAAAVAAAAUHJvdG9uIFBhc3MvZGF0YS5qc29uPcyxDoJADAbgV7l0PgdXRjc34qhxaKCXkNxdSa8ohNy7WxAdmr9pv3YFyp0so1IPTcBYyMMLp6gFmhXCMOsktLUZkyVchN+FxNE8shjyMCglw48ViqKaOXvoUXE70mXcjjLb3EMixd/meNcKK2fHIcQhk7tfW3fgPRq4EUb3VafAklD/eBfVQ8dZKat9rbU+rT5QSwECFAMUAAAACAAAAE5dL0PYwJIAAADUAAAAFQAAAAAAAAAAAAAAgAEAAAAAUHJvdG9uIFBhc3MvZGF0YS5qc29uUEsFBgAAAAABAAEAQwAAAMUAAAAAAA==";

function file(name, mimeType, content, encoding = "utf8") {
  return {
    name,
    mimeType,
    buffer: Buffer.from(content, encoding),
  };
}

function jsonFile(name, data) {
  return file(
    name,
    "application/json",
    JSON.stringify({ encrypted: false, ...data }),
  );
}

function loginFixture(origin) {
  const name = "Imported origin login";
  const notes = "Imported locally from Bitwarden JSON";
  const login = {
    username: "offline-fixture-user",
    password: "browser-offline-fixture-password",
    uris: [{ uri: origin }],
  };
  return {
    providerId: "bitwarden",
    format: "bitwarden-json",
    name,
    notes,
    file: jsonFile("bitwarden-browser.json", {
      folders: [],
      items: [{ id: "export-login", type: 1, name, notes, login }],
    }),
  };
}

function protonNote() {
  const name = "Proton offline JSON note";
  const notes = "Real Proton-format JSON note";
  const data = { type: "note", metadata: { name, note: notes }, content: {} };
  return {
    name,
    notes,
    file: jsonFile("proton-browser.json", {
      vaults: {
        fixture: { name: "Browser exports", items: [{ state: 1, data }] },
      },
    }),
  };
}

export function backupImportFixtures(origin) {
  const proton = { providerId: "proton-pass", format: "protonpass-json" };
  return [
    loginFixture(origin),
    {
      providerId: "1password",
      format: "1password-csv",
      name: "1Password offline note",
      notes: "CSV note imported locally",
      file: file(
        "onepassword-browser.csv",
        "text/csv",
        "title,password,username,url,notes,archived,tags\n1Password offline note,,,,CSV note imported locally,false,browser\n",
      ),
    },
    { ...proton, ...protonNote() },
    {
      ...proton,
      name: "Proton offline ZIP note",
      notes: "Real Proton-format offline note",
      // A deflated archive containing only Proton Pass/data.json.
      file: file("proton-browser.zip", "application/zip", protonZip, "base64"),
    },
    {
      providerId: "byo-secret-backend",
      format: "env-file",
      name: "BROWSER_OFFLINE_SECRET",
      notes: "",
      file: file(
        "browser.env",
        "text/plain",
        "BROWSER_OFFLINE_SECRET=browser-env-fixture-value\n",
      ),
    },
  ];
}
