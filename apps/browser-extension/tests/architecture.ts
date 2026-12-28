// Auth architectures authored after freezing worker c46c61b0. The mock Host
// sees only the URLs approved by the synthetic user and the form capability.
const copy = [
  [
    "New password",
    "Confirm new password",
    "Save password",
    "Email",
    "Password",
    "Sign in",
    "Sign out",
  ],
  [
    "Nueva contraseña",
    "Confirmar contraseña",
    "Guardar contraseña",
    "Correo electrónico",
    "Contraseña",
    "Iniciar sesión",
    "Cerrar sesión",
  ],
  [
    "Nouveau mot de passe",
    "Confirmer le mot de passe",
    "Enregistrer le mot de passe",
    "Courriel",
    "Mot de passe",
    "Se connecter",
    "Se déconnecter",
  ],
  [
    "Neues Passwort",
    "Passwort bestätigen",
    "Passwort speichern",
    "E-Mail-Adresse",
    "Passwort",
    "Anmelden",
    "Abmelden",
  ],
] as const;
const types = [
  "single-field",
  "session-exchange",
  "async-fetch",
  "push-approval",
  "hydrated-account",
  "combined",
] as const;
export function architecture(id: number) {
  const i = id - 136;
  const type = types[Math.floor(i / 4)];
  const language = i % 4;
  const labels = copy[language];
  if (!labels || !type) throw Error("unknown architecture");
  const [newLabel, confirm, save, email, pass, enter, logout] = labels;
  const ajax = type === "async-fetch";
  const delayed = type === "hydrated-account" || type === "combined";
  return {
    name: type + "-" + ["en", "es", "fr", "de"][language],
    single: type === "single-field",
    exchange: type === "session-exchange" || type === "combined",
    push: type === "push-approval" || type === "combined",
    ajax,
    account() {
      const html = `<section><h1>Workspace</h1><button aria-label="person@example.test">P</button><a href="/end" aria-label="${logout}">↪</a></section>`;
      return delayed
        ? `<main aria-busy=true>Loading…</main><template>${html}</template><script>setTimeout(()=>document.querySelector('[aria-busy]').replaceWith(document.querySelector('template').content.cloneNode(true)),580)</script>`
        : html;
    },
    form(
      login: boolean,
      n: Record<"identifier" | "secret" | "primary" | "confirmation", string>,
      nonce: string,
    ) {
      const field = (name: string, label: string, purpose: string) =>
        `<div><label>${label}<input name="${name}" required autocomplete="${purpose}" type="${purpose === "username" ? "email" : "password"}"></label></div>`;
      const fields = login
        ? [
            field(n.identifier, email, "username"),
            field(n.secret, pass, "current-password"),
          ]
        : [
            field(n.primary, newLabel, "new-password"),
            ...(this.single
              ? []
              : [field(n.confirmation, confirm, "new-password")]),
          ];
      if (language === 2) fields.reverse();
      return `<aside><form action="/search"><input type=search name=query><button>Search</button></form></aside>
 <form method=post><input name=nonce type=hidden value="${nonce}">${fields.join("")}<button><span>${login ? enter : save}</span></button></form>
 <script>const f=document.forms[1]; const b=f.querySelector("button"); b.disabled=true;let timer;
 f.addEventListener("input",()=>{clearTimeout(timer);b.disabled=true;timer=setTimeout(()=>b.disabled=!f.checkValidity(),150)});
 ${ajax ? `f.onsubmit=async e=>{e.preventDefault();const reply=await fetch(location.href,{method:"POST",body:new URLSearchParams(new FormData(f))});if(reply.ok){const result=await reply.json();if(result.next)location.assign(result.next);else f.replaceWith("Updated")}}` : ""}
 </script>`;
    },
  };
}
