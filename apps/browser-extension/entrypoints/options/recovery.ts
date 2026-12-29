import { actionKey } from "../../runner/action-key";
import { browserGrants } from "../../runner/browser";
import { drivable, withinOrigin } from "../../runner/origin";
import { RunnerSettings } from "../../runner/settings";
import type { SealedKv } from "../../runner/store";
import { delay, injectorFor } from "../../runner/tab";
import { grantCleanup } from "../../runner/temporary-grant";
import type { RunnerVault } from "../../runner/vault";
import { vaultMailPage, vaultSecurityPage } from "../../runner/vault-app";

// Isolated world. Only accept one unambiguous, same-page email POST.
// No selectors from the service and no retry after submitting.
function requestEmail(url: string, email: string) {
  const blocked = () =>
    window !== top ||
    location.href !== url ||
    document.querySelector(
      "iframe,object,embed,[data-sitekey],[autocomplete~='one-time-code'],[autocomplete~='webauthn'],[role=dialog]",
    ) !== null ||
    /captcha|security check|verify (?:that )?you|robot check|human verification|challenge|verification code|one.time code|passkey|security key|two.factor|approve (?:this|the) sign.in/i.test(
      document.body.innerText,
    );
  if (blocked()) return false;
  const forms = Array.from(document.forms).filter((f) =>
    Array.from(f.elements).some(
      (e) => e instanceof HTMLInputElement && e.type === "email",
    ),
  );
  const form = forms[0];
  const invalidForm = (form: HTMLFormElement) =>
    forms.length !== 1 ||
    form.method !== "post" ||
    !!form.target ||
    Object.getOwnPropertyDescriptor(
      HTMLFormElement.prototype,
      "action",
    )?.get?.call(form) !== url;
  if (!form || invalidForm(form)) return false;
  const controls = Array.from(form.elements).filter(
    (e) =>
      !(e instanceof HTMLInputElement && e.type === "hidden") &&
      !(e instanceof HTMLFieldSetElement),
  );
  const input = controls.find(
    (e) => e instanceof HTMLInputElement && e.type === "email",
  );
  const button = controls.find(
    (e) =>
      e instanceof HTMLButtonElement ||
      (e instanceof HTMLInputElement && e.type === "submit"),
  );
  const unsafeControls = (button: HTMLElement) =>
    ["formaction", "formtarget", "formmethod"].some((a) =>
      button.hasAttribute(a),
    ) ||
    controls.some(
      (e) =>
        !form.contains(e) ||
        e.matches(":disabled") ||
        !e.getClientRects().length,
    );
  if (
    controls.length !== 2 ||
    !(input instanceof HTMLInputElement) ||
    input.readOnly ||
    !(
      button instanceof HTMLButtonElement || button instanceof HTMLInputElement
    ) ||
    button.type !== "submit" ||
    unsafeControls(button) ||
    !/reset|recover|send|email/i.test(
      button instanceof HTMLInputElement ? button.value : button.innerText,
    )
  )
    return false;
  input.value = email;
  if (!form.checkValidity()) return false;
  form.requestSubmit(button);
  return true;
}

// The app owns the mailbox. The extension never requests permission on
// webmail, receives the message, or reads the link from the vault.
async function requestAndWait(
  origin: string,
  forgot: string,
  email: string,
  app: string,
  say: (text: string) => void,
) {
  const { id } = await browser.tabs.create({
    active: false,
    url: forgot,
  });
  if (id === undefined) throw Error("No tab");
  const since = Date.now();
  try {
    const deadline = since + 10000;
    while (Date.now() < deadline) {
      const tab = await browser.tabs.get(id);
      if (tab.status === "complete" && tab.url === forgot) break;
      await delay(50);
    }
    if (
      Date.now() >= deadline ||
      !(await injectorFor(id, origin).inject(requestEmail, [forgot, email], 0))
    )
      throw Error("Request stopped");
    const mailbox = vaultMailPage(app, origin, since);
    say("Check your inbox, then return here to confirm.");
    await browser.tabs.create({ active: false, url: mailbox });
    const confirmed = await confirmAccess(origin, undefined, email);
    if (!confirmed || Date.now() - since > 120000)
      throw Error("Confirmation cancelled or expired");
  } finally {
    if (await injectorFor(id, origin).onOrigin())
      await browser.tabs.remove(id).catch(() => undefined);
  }
}

// The browser prompt needs a fresh click after asynchronous local checks.
// Existing access still needs confirmation and may be withdrawn while the dialog is open.
export async function recoveryAccess(
  origin: string,
  requestSite: (origin: string) => Promise<boolean>,
) {
  const grants = browserGrants();
  return (await grants.has(origin))
    ? () => grants.has(origin)
    : () => requestSite(origin);
}

function confirmAccess(
  origin: string,
  requestSite?: () => Promise<boolean>,
  email?: string,
) {
  const dialog = document.createElement("dialog");
  const allow = document.createElement("button");
  const cancel = document.createElement("button");
  dialog.setAttribute(
    "aria-label",
    requestSite ? "Site access" : "Confirm reset",
  );
  allow.type = cancel.type = "button";
  cancel.className = "secondary";
  actionKey(
    allow,
    requestSite ? "Allow site access" : "I verified the account",
  );
  actionKey(cancel, "Cancel");
  dialog.append(
    requestSite
      ? `Request a reset email from ${origin}? You need access to your inbox.`
      : `Your vault is open in another tab. In your inbox, check the sender and open the new reset link for ${email} in this browser. Confirm only if ${origin} shows the right account. This allows access for 30 minutes.`,
    cancel,
    allow,
  );
  document.body.append(dialog);
  return new Promise<boolean>((resolve, reject) => {
    dialog.onclose = () => resolve(false);
    cancel.onclick = () => dialog.close();
    allow.onclick = () => {
      if (!requestSite) return resolve(true);
      allow.disabled = true;
      cancel.disabled = true;
      dialog.oncancel = (event) => event.preventDefault();
      try {
        requestSite().then(resolve, reject);
      } catch (error) {
        reject(error);
      }
    };
    dialog.showModal();
    if (!requestSite) setTimeout(() => dialog.close(), 120000);
  }).finally(() => dialog.remove());
}

function selectedSite() {
  const origin =
    document.querySelector<HTMLSelectElement>("#drive-origin")?.value ?? "";
  const forgot =
    document.querySelector<HTMLInputElement>("#forgot-url")?.value.trim() ?? "";
  if (
    !drivable(origin) ||
    !withinOrigin(forgot, origin) ||
    new URL(forgot).href !== forgot ||
    /[?#]/.test(forgot)
  )
    return null;
  return { origin, forgot };
}

async function prerequisites(
  vault: RunnerVault,
  kv: SealedKv,
  origin: string,
  forgot: string,
) {
  if (!browser.windows?.create)
    return {
      error:
        "This browser cannot verify a private login. Use a desktop browser.",
    };
  const app = await kv.get("vault.app");
  if (!app) return { error: "Save your vault app address first." };
  const entry = await vault.getEntry(origin);
  if (
    !entry?.standard ||
    !entry.username.includes("@") ||
    Object.values(entry.standard).includes(forgot)
  )
    return { error: "Save a standard profile with your email address first." };
  if (!(await browser.extension.isAllowedIncognitoAccess()))
    return { error: "Allow private windows to verify your new login first." };
  vaultSecurityPage(app);
  return { app, entry, change: entry.standard.change };
}

export function bindRecovery(
  vault: RunnerVault,
  kv: SealedKv,
  requestSite: (origin: string) => Promise<boolean>,
  arm: (origin: string) => Promise<void>,
  say: (message: string) => void,
) {
  const button = document.querySelector<HTMLButtonElement>("#request-reset");
  if (!button) return;
  button.onclick = async () => {
    const selected = selectedSite();
    if (!selected)
      return say("Enter the permanent request page for the selected site.");
    const { origin, forgot } = selected;
    button.disabled = true;
    let release: (() => Promise<void>) | undefined;
    try {
      const checked = await prerequisites(vault, kv, origin, forgot);
      if ("error" in checked)
        return say(checked.error ?? "Recovery unavailable.");
      const { app, entry, change } = checked;
      const cleanup = await grantCleanup(origin, new RunnerSettings(kv));
      const consent = await recoveryAccess(origin, requestSite);
      if (!(await confirmAccess(origin, consent)))
        return say("Site access declined.");
      release = cleanup;
      await requestAndWait(origin, forgot, entry.username, app, say);
      const current = await vault.getEntry(origin);
      if (
        current?.username !== entry.username ||
        current.standard?.change !== change ||
        (await kv.get("vault.app")) !== app
      )
        throw Error("Profile changed");
      await arm(origin);
    } catch {
      say(
        "Recovery stopped. Check your request page and mailbox before starting again.",
      );
    } finally {
      await release?.().catch(() =>
        say(
          "Check site permissions in your browser. Access could not be removed.",
        ),
      );
      button.disabled = false;
    }
  };
}
