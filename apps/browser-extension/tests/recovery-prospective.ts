// Separate from development and policy-matrix labels. Frozen worker
// 60166ea57d4e40c3f51c5361cfbe36f691531b95417f0429a0466d02c10625e1.
const designs = [
  [
    "Greenline Transit",
    "New password for online tickets",
    "Please re-enter your password",
    "Save my password",
    "Customer email",
    "Sign in",
  ],
  [
    "Alpine School",
    "Choose a password for the parent portal",
    "Type your password again",
    "Update password",
    "Email or username",
    "Continue",
  ],
  [
    "Source Print",
    "Create your account password",
    "Repeat this password",
    "Finish setup",
    "Work email",
    "Log in",
  ],
  [
    "Summit Lending",
    "New online banking password",
    "Confirm the password above",
    "Apply changes",
    "User ID",
    "Sign in",
  ],
  [
    "Harbor Post",
    "Password (at least twelve characters)",
    "Repeat password",
    "Save password",
    "Email",
    "Sign in",
  ],
  [
    "Cornerstone Arts",
    "Choose a fresh password",
    "Password confirmation",
    "Reset my password",
    "Email address",
    "Log in",
  ],
] as const;
export function prospective(id: number, login: boolean, nonce: string) {
  const index = id - 80;
  const variant = designs[Math.floor(index / 4)];
  if (!variant) throw Error("unknown fixture");
  const [brand, first, again, save, user, enter] = variant;
  const layout = index % 4;
  const field = (name: string, label: string) => {
    const key = crypto.randomUUID();
    const hint =
      name === "email"
        ? "username"
        : name === "password"
          ? "current-password"
          : "new-password";
    const attrs = `name="${name}" id="${key}" type="${name === "email" ? "text" : "password"}" required ${layout === 2 ? "" : `autocomplete="${hint}"`}`;
    return layout === 0
      ? `<label>${label}<input ${attrs}></label>`
      : `<div><label for="${key}">${label}</label><input ${attrs}></div>`;
  };
  const fields = login
    ? field("email", user) + field("password", "Password")
    : field("new", first) + field("confirm", again);
  const button = `<button type=submit id=save ${layout === 1 ? "disabled" : ""}>${login ? enter : save}</button>`;
  const html = `<h1>${login ? "Returning customers" : "Account recovery"}</h1>
<form method=post><input type=hidden name=nonce value="${nonce}">
${layout === 3 ? button : ""}
<fieldset><legend>${login ? "Account details" : "Password requirements"}</legend>
${fields}</fieldset>
<button type=button>${layout % 2 ? "Show password" : "Help"}</button>
${layout === 3 ? "" : button}</form>
<script>
const form=document.querySelector("form")
const save=form.querySelector("#save")
if(save.disabled)form.addEventListener("input",()=>{
if(form.checkValidity())setTimeout(()=>save.disabled=false,180)
})
if(${layout === 3}){
 const input=form.querySelector('input[type=password]')
 input.disabled=true
 setTimeout(()=>input.disabled=false,220)
}
</script>`;
  return { brand, html };
}
