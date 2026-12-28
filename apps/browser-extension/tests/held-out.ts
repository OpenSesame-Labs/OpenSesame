// Written after the final extension build. Fresh per-login cookies bind the
// CSRF value to the private session. A preview session must never be reused.
export function heldOut(id: number) {
  const index = id - 160;
  const name = [
    "library",
    "benefits",
    "retail",
    "insurer",
    "publications",
    "membership",
    "shipping",
    "events",
    "passkey-only",
    "federated-only",
    "username-first",
    "otp-only",
  ][index];
  if (!name) throw Error("unknown holdout");
  return {
    name,
    single: index % 3 === 0,
    push: index === 2 || index === 5,
    exchange: index === 1 || index === 5 || index === 6,
    ajax: false,
    account() {
      const body = `<nav><a href="/help">Help</a><button aria-label="Log out">⏻</button></nav><section><h2>Account details</h2><address>person@example.test</address></section>`;
      if (index % 2) return body;
      return `<article aria-busy=true>Synchronizing your account</article><template>${body}</template><script>
   setTimeout(()=>document.querySelector("article").replaceWith(document.querySelector("template").content.cloneNode(true)),415)</script>`;
    },
    form(
      login: boolean,
      n: Record<"identifier" | "secret" | "primary" | "confirmation", string>,
      nonce: string,
    ) {
      if (login && index >= 8)
        return (
          [
            '<h1>Use a passkey</h1><input autocomplete="username webauthn">',
            "<button>Sign in with Microsoft</button>",
            "<form method=post><input autocomplete=username><button>Continue</button></form>",
            "<h1>Verification code</h1><input autocomplete=one-time-code>",
          ][index - 8] ?? ""
        );
      const field = (purpose: string, label: string, key: string) => {
        const ref = crypto.randomUUID();
        return `<section><strong id="${ref}">${label}</strong><input aria-labelledby="${ref}" name="${key}" autocomplete="${purpose}" required type="${purpose === "username" ? "text" : "password"}"></section>`;
      };
      const fields = login
        ? [
            field("username", "Email address", n.identifier),
            field("current-password", "Password", n.secret),
          ]
        : [
            field("new-password", "Choose a new password", n.primary),
            ...(this.single
              ? []
              : [
                  field(
                    "new-password",
                    "Enter the new password again",
                    n.confirmation,
                  ),
                ]),
          ];
      if (index % 2) fields.reverse();
      const caption = login
        ? index % 2
          ? "Continue"
          : "Log in"
        : index % 2
          ? "Update password"
          : "Save changes";
      const form = `<form method=post><input type=hidden name=nonce value="${nonce}">
    <button type=button>Help</button><fieldset>${fields.join("")}</fieldset>
    <button aria-label="${caption}"><span>→</span></button></form>`;
      return `<header>Member portal</header><form action=/search><input type=search><button>Search</button></form>
   <main>Loading…</main><template>${form}</template><script>
   setTimeout(()=>{
     document.querySelector("main").append(document.querySelector("template").content.cloneNode(true));
     const target=document.forms[1];
     const save=target.querySelector("button[aria-label]");
     save.disabled=true;
     target.addEventListener("input",()=>{
        if(target.checkValidity())setTimeout(()=>save.disabled=false,120);
     });
   },160)</script>`;
    },
  };
}
