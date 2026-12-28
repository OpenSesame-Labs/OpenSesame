// Frozen release audit. Each row is one additional design, served once per build.
const copy = [
  [
    "Ridge Telecom",
    "Create a new portal password",
    "Re-enter the password",
    "Save new password",
    "Continue",
  ],
  [
    "Beacon Realty",
    "Set your password",
    "Repeat your new password",
    "Save",
    "Sign in",
  ],
  [
    "Union Archive",
    "New library password",
    "Confirm the new library password",
    "Change password",
    "Log in",
  ],
  ["Farmland Market", "Pick a password", "Type it again", "Finish", "Sign in"],
  [
    "Trail Music",
    "Your replacement password",
    "Confirm replacement password",
    "Update password",
    "Sign in",
  ],
  [
    "Station News",
    "New password — eight or more characters",
    "New password again",
    "Save changes",
    "Continue",
  ],
  [
    "Orbit Fitness",
    "Choose your gym password",
    "Enter password again",
    "Set password",
    "Login",
  ],
  [
    "Atlas Cinema",
    "Create password for online access",
    "Retype password to confirm",
    "Confirm and save",
    "Log in",
  ],
] as const;
export function auditBrand(id: number) {
  const item = copy[id - 104];
  if (!item) throw Error("missing audit design");
  return item[0];
}
export function auditForm(id: number, login: boolean, nonce: string) {
  const text = copy[id - 104];
  if (!text) throw Error("missing audit design");
  const [, primary, confirmation, save, signin] = text;
  const fields = login
    ? [
        ["email", "Email address", "username"],
        ["password", "Password", "current-password"],
      ]
    : [
        ["new", primary, "new-password"],
        ["confirm", confirmation, "new-password"],
      ];
  const inputs = fields
    .map(
      ([name, label, hint]) =>
        `<p><label>${label}<input required name="${name}" autocomplete="${hint}" type="${name === "email" ? "email" : "password"}"></label></p>`,
    )
    .join("");
  return `<section aria-label="Member services"><h2>${login ? "Your account" : "Restore access"}</h2>
<form method=post><input type=hidden name=nonce value="${nonce}">
<div class=panel>${inputs}</div>
<footer><button type=submit ${id % 2 ? "disabled" : ""} id=save>${login ? signin : save}</button>
<a href="/help">Need assistance?</a></footer></form></section>
<script>
const f=document.forms[0]
const send=f.querySelector("#save")
f.oninput=()=>{if(f.checkValidity())setTimeout(()=>send.disabled=false,120)}
</script>`;
}
