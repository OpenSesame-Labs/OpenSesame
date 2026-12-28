// Written after freezing worker 40d7362f. No names, labels, DOM positions,
// markup or fixture-specific form selectors are sent to the extension.
const designs = [
  [
    "Tidepool Classes",
    "Create a new password for your family",
    "Confirm this password",
    "Update password",
    "Member email",
    "Sign in",
  ],
  [
    "Greyhound Arts",
    "New member password",
    "Please enter your password again",
    "Save and continue",
    "Email address",
    "Continue",
  ],
  [
    "Thistle Research",
    "Your new password (minimum 12 characters)",
    "Repeat the new password",
    "Reset password",
    "Work email",
    "Log in",
  ],
  [
    "Citrine Utilities",
    "Set a new password",
    "Confirm your new password",
    "Apply changes",
    "Email or username",
    "Login",
  ],
  [
    "Coldwater Services",
    "Choose a password",
    "Retype your password",
    "Save password",
    "Email",
    "Continue",
  ],
  [
    "Ridgeway Pharmacy",
    "Create your new password",
    "Confirm new password",
    "Change password",
    "Account email",
    "Sign in securely",
  ],
  [
    "Spire Ticketing",
    "New password for this account",
    "Repeat your password",
    "Save changes",
    "Username",
    "Sign in",
  ],
  [
    "Copperwheel Press",
    "Choose your subscriber password",
    "Password confirmation",
    "Finish setup",
    "Email address",
    "Sign in",
  ],
  [
    "Puddle Library",
    "Choose a strong new password",
    "Confirm password",
    "Set password",
    "Email",
    "Log in",
  ],
  [
    "Public Square Cinema",
    "Create an account password",
    "Enter your password again",
    "Save my password",
    "Username",
    "Continue",
  ],
  [
    "Reservoir Collective",
    "New password",
    "Retype password to confirm",
    "Confirm password reset",
    "Email address",
    "Sign in",
  ],
  [
    "Rainier Supply",
    "Set your new password",
    "Repeat password",
    "Update my password",
    "Business email",
    "Log in",
  ],
] as const;
type Names = Record<
  "identifier" | "primary" | "confirmation" | "secret",
  string
>;
export function designFor(id: number) {
  const index = id - 112;
  const theme = Math.floor(index / 2);
  const design = designs[theme];
  if (!design) throw Error("unknown design");
  const [name, first, repeat, save, username, enter] = design;
  const alternate = index % 2 === 1;
  return {
    name,
    form(login: boolean, n: Names, nonce: string) {
      const input = (
        name: string,
        label: string,
        purpose: string,
        shift: number,
      ) => {
        const key = `f${crypto.randomUUID()}`;
        const kind =
          purpose !== "username" ? "password" : alternate ? "text" : "email";
        const attrs = `type="${kind}" id="${key}" name="${name}" required autocomplete="${purpose}"`;
        switch ((index + shift) % 5) {
          case 0:
            return `<p><label for="${key}">${label}</label><input ${attrs}></p>`;
          case 1:
            return `<div><label><strong>${label}</strong><input ${attrs}></label></div>`;
          case 2:
            return `<section><h3 id="${key}-prompt">${label}</h3><input ${attrs} aria-labelledby="${key}-prompt"></section>`;
          case 3:
            return `<div><input ${attrs} aria-label="${label}" placeholder="Enter here"></div>`;
          default:
            return `<p><input ${attrs} placeholder="${label}"></p>`;
        }
      };
      const controls = () => {
        const fields = login
          ? [
              input(n.identifier, username, "username", 0),
              input(n.secret, "Account password", "current-password", 1),
            ]
          : [
              input(n.primary, first, "new-password", 0),
              input(n.confirmation, repeat, "new-password", 1),
            ];
        if (alternate && theme % 2 === 0) fields.reverse();
        return fields.join("");
      };
      const button = `<button type="submit" ${alternate ? "disabled" : ""}><span>${login ? enter : save}</span></button>`;
      const helper = `<button type="button">${theme % 2 ? "Show password" : "Help"}</button>`;
      const inner = `<input type=hidden name=nonce value="${nonce}">${theme % 3 === 0 ? helper : ""}
  ${theme % 3 === 1 ? button : ""}<fieldset><legend>${login ? "Member sign in" : "Choose a replacement"}</legend>${controls()}</fieldset>
  ${theme % 3 === 1 ? helper : ""}${theme % 3 !== 1 ? button : ""}`;
      const card = `<form method=post>${inner}</form>`;
      return `<section><h1>${login ? "Member access" : "Account recovery"}</h1>
  <p>${login ? "Use your registered details." : "Use twelve or more characters. This link expires in fifteen minutes."}</p>
  ${theme % 2 ? "<form action=/find><label>Search help<input type=search name=q></label><button>Search</button></form>" : ""}
  <article>${alternate ? "Loading…" : card}</article><nav><a href=/support>Get assistance</a></nav>
  ${
    alternate
      ? `<template>${card}</template><script>
    setTimeout(()=>{
      const region=document.querySelector("article")
      region.replaceChildren(document.querySelector("template").content.cloneNode(true))
      const form=region.querySelector("form")
      const button=form.querySelector("button[type=submit]")
      let timer
      form.addEventListener("input",()=>{
        clearTimeout(timer)
        button.disabled=true
        if(form.checkValidity())timer=setTimeout(()=>button.disabled=false,${100 + theme * 14})
      })
    },${80 + theme * 15})
  </script>`
      : ""
  }
  </section>`;
    },
  };
}
