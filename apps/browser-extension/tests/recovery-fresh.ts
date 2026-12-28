// Additional fixtures authored after freezing the release worker. No strings
// from this module are bundled into the extension or used to train the model.
export function freshForm(
  id: number,
  login: boolean,
  nonce: string,
  confirm: boolean,
) {
  const variant = Math.floor((id - 64) / 4);
  const layout = id % 4;
  const copy = [
    [
      "Member email",
      "New password for your membership",
      "Confirm your password",
      "Save and continue",
      "Sign in",
    ],
    [
      "Email address",
      "Create your password",
      "Repeat new password",
      "Update password and sign out",
      "Log in",
    ],
    [
      "Username",
      "New password (minimum 12 characters)",
      "Enter new password again",
      "Set password",
      "Continue",
    ],
    [
      "Email or username",
      "Choose your new password",
      "Retype your password",
      "Confirm password reset",
      "Sign in securely",
    ],
  ][variant];
  if (!copy) throw new Error("No such recovery site");
  const [email, create, repeat, save, loginLabel] = copy;
  function row(name: string, label: string | undefined) {
    const key = crypto.randomUUID();
    return `<div class=row><label for="${key}">${label}</label>
      <input id="${key}" name="${name}" type="${name === "email" ? "text" : "password"}" required
        autocomplete="${name === "email" ? "username" : name === "password" ? "current-password" : "new-password"}"
        aria-describedby="notice"></div>`;
  }
  const fields = login
    ? row("email", email) + row("password", "Account password")
    : row("new", create) + (confirm ? row("confirm", repeat) : "");
  const action = `<button id="save" type="submit" ${layout % 2 ? "aria-disabled=true" : ""}>${login ? loginLabel : save}</button>`;
  return `<nav><a href="/faq">Help desk</a></nav>
    <h1>${login ? "Member access" : "Restore access"}</h1>
    <form method=post>
    <input type=hidden name=nonce value="${nonce}">
    <p id=notice>${login ? "Use the details on your membership." : "Use at least twelve characters. Do not reuse your old password."}</p>
    <section ${layout === 2 ? 'style="display:flex;flex-direction:column-reverse"' : ""}>
    ${layout === 2 ? action : ""}${fields}${layout !== 2 ? action : ""}
    </section>
    <details><summary>More options</summary><button type=button disabled>Contact support</button></details>
    <a href="/cancel">Return to homepage</a></form>
    <script>
    const form=document.querySelector("form"), save=document.querySelector("#save");
    if(${layout === 3}){
      const control=form.querySelector(".row input");
      control.disabled=true;
      setTimeout(()=>control.disabled=false,240)
    }
    if(save.getAttribute("aria-disabled")==="true"){
      form.addEventListener("submit",e=>{if(save.getAttribute("aria-disabled")==="true")e.preventDefault()})
      form.addEventListener("change",()=>{
        if([...form.querySelectorAll(".row input")].every(n=>n.value.length>0)){
          setTimeout(()=>save.setAttribute("aria-disabled","false"),160)
        }
      })
    }
    </script>`;
}
