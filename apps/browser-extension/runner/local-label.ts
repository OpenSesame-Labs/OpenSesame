import type { StandardField } from "./standard-page";

// Keep raw text for the stale observation check. Only translate complete
// phrases that agree with the browser-declared field purpose.
const captions = {
  "new-password": [
    [
      /^(nueva contraseña|nouveau mot de passe|neues passwort)$/iu,
      "New password",
    ],
    [
      /^(confirmar (?:la )?(?:nueva )?contraseña|confirmer le (?:nouveau )?mot de passe|passwort bestätigen|passwort wiederholen)$/iu,
      "Confirm new password",
    ],
  ],
  "current-password": [[/^(contraseña|mot de passe|passwort)$/iu, "Password"]],
  username: [
    [
      /^(correo electrónico|correo|adresse e-mail|courriel|e-mail-adresse|benutzername)$/iu,
      "Email",
    ],
  ],
  button: [
    [
      /^(guardar contraseña|cambiar contraseña|enregistrer le mot de passe|passwort speichern|passwort ändern)$/iu,
      "Save password",
    ],
    [/^(iniciar sesión|acceder|se connecter|anmelden)$/iu, "Sign in"],
  ],
} satisfies Record<string, [RegExp, string][]>;
export function localLabel(field: StandardField) {
  const key = field.kind === "button" ? "button" : field.autocomplete;
  const label = field.label.normalize("NFC").trim().replace(/\s+/g, " ");
  const group = Object.entries(captions).find(([purpose]) => purpose === key);
  const match = group?.[1].find(([pattern]) => pattern.test(label));
  return match ? { ...field, label: match[1] } : field;
}
