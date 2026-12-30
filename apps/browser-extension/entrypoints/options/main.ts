/**
 * The local runner's options page: the person's own credential store, their
 * Host session, the recovery key a candidate is backed up to, and the one site
 * they let the runner drive right now.
 *
 * Everything written here goes through the same sealed store the background
 * reads (`runner/store.ts`, ADR 0149). A secret is only ever typed into a
 * write-only field and cleared once saved; nothing on this page shows a stored
 * value. The one reveal is the recovery of a backed-up candidate, which needs
 * the private key the person holds and shows the value to them alone.
 */
import { createApiClient } from "@opensesame/api-client";
import { overlapCast } from "@opensesame/os-domain";
import { mountKeys } from "../../runner/action-key";
import { backupId, createRecoveryKey, openBackup } from "../../runner/backup";
import {
  type FormError,
  entryFromForm,
  readForm,
} from "../../runner/credential-form";
import { recoverBackup } from "../../runner/host";
import { resolveHostBase } from "../../runner/host-base";
import { drivable, matchPattern, originOf } from "../../runner/origin";
import type { RunnerStatus } from "../../runner/service";
import { RunnerSettings } from "../../runner/settings";
import { SealedKv, browserStore } from "../../runner/store";
import { RunnerVault } from "../../runner/vault";
import { bindLive } from "./live";
import { bindNavigation } from "./navigation";
import { bindProvider } from "./provider";
import { bindRecovery } from "./recovery";
import { type Row, rows } from "./rows";
import { bindVaultAppNavigation } from "./vault-app";

mountKeys(document);

const kv = new SealedKv(browserStore());
const settings = new RunnerSettings(kv);
const vault = new RunnerVault(kv);

function el<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`missing #${id}`);
  return overlapCast(found);
}

function say(text: string) {
  const hint = el("hint");
  hint.hidden = text === "";
  hint.textContent = text;
}

async function status(): Promise<RunnerStatus | null> {
  const reply = overlapCast(
    await browser.runtime.sendMessage({ type: "opensesame.runner.status" }),
  );
  return reply && !reply.error ? overlapCast(reply) : null;
}

async function arm(origin: string) {
  const reply = overlapCast(
    await browser.runtime.sendMessage({
      type: "opensesame.runner.arm",
      origin,
    }),
  );
  say(
    reply.result === "armed"
      ? `Allowed ${origin} for 30 minutes.`
      : `Not armed: ${reply.result ?? reply.error}.`,
  );
  await render();
}

async function disarm(origin: string) {
  await browser.runtime.sendMessage({
    type: "opensesame.runner.disarm",
    origin,
  });
  await render();
}

let update: ReturnType<typeof setTimeout> | undefined;
async function render() {
  clearTimeout(update);
  const now = await status().catch(() => null);
  if (!now) {
    say("Reopen the extension and try again.");
    return;
  }
  if (now.active.length || now.armed.length) {
    update = setTimeout(() => {
      if (!document.hidden) void render();
    }, 2000);
  }
  rows(el("ready"), [
    { text: "Server connection", ok: now.session },
    {
      text: "Private window allowed (to prove a login)",
      ok: now.privateAllowed,
    },
    { text: "Recovery key for backups", ok: now.recovery },
    {
      text: `Saved logins: ${now.credentials.length}`,
      ok: now.credentials.length > 0,
    },
  ]);
  const pass = now.lastPass;
  if (pass) {
    const why = pass.error ?? pass.skipped.join(", ");
    rows(el("pass"), [
      {
        text: `Last check: ${pass.driven} runs, ${pass.settled} steps${why ? `, ${why}` : ""}`,
        ok: pass.error === null,
      },
    ]);
  }
  rows(
    el("credentials"),
    now.credentials.map((origin) => ({
      text: origin,
      action: ["Remove", () => void vault.removeEntry(origin).then(render)],
    })),
  );
  const choice = el<HTMLSelectElement>("drive-origin");
  const selected = choice.value;
  const empty = now.credentials.length === 0;
  choice.replaceChildren(
    ...(empty
      ? [new Option("Save a credential first", "")]
      : now.credentials.map((origin) => new Option(origin, origin))),
  );
  if (now.credentials.includes(selected)) choice.value = selected;
  choice.disabled = empty;
  el<HTMLButtonElement>("drive-arm").disabled = empty;
  rows(
    el("armed"),
    now.armed.map((row) => ({
      key: row.origin,
      text: `${row.origin} until ${new Date(row.expiresAt).toLocaleTimeString()}${row.granted ? "" : " (browser grant removed)"}`,
      ok: row.granted,
      action: ["Stop", () => void disarm(row.origin)],
    })),
  );
  rows(
    el("held"),
    now.candidates.map((candidate) => {
      const row: Row = {
        key: candidate.handle,
        text: candidate.review
          ? `${candidate.origin} · ${candidate.review === "verified" ? "Sign-in succeeded but saving is incomplete." : "Password may have changed."} Recover the backup and check access before another reset.`
          : `${candidate.origin} · ${candidate.state} · ${candidate.handle}`,

        action: ["Recover", () => void recover(candidate.handle)],
      };
      if (
        candidate.review &&
        !now.active.length &&
        !now.armed.some((a) => a.origin === candidate.origin)
      ) {
        row.resolve = () => {
          if (
            window.confirm(
              "Have you signed in independently and saved the working password? This clears the warning and keeps the backup.",
            )
          )
            void vault.retireAfterRecovery(candidate.handle).then(render);
        };
      }
      return row;
    }),
  );
}

/** Open a candidate's backup with the private key the person pasted. */
async function recover(handle: string) {
  const out = el("revealed");
  out.textContent = "";
  const token = await settings.token();
  if (!token) {
    say("Connect to the server first.");
    return;
  }
  try {
    const client = createApiClient({
      baseUrl: await resolveHostBase(),
      accessToken: token,
    });
    const bytes = await recoverBackup(client, backupId(handle));
    if (!bytes) {
      say("There’s no backup for this password.");
      return;
    }
    const key: JsonWebKey = JSON.parse(
      el<HTMLTextAreaElement>("reveal-key").value,
    );
    out.textContent = await openBackup(key, bytes);
    say("Shown for 30 seconds.");
    setTimeout(() => {
      out.textContent = "";
    }, 30_000);
  } catch {
    say("That key does not open this backup.");
  }
}

function describe(error: FormError): string {
  switch (error) {
    case "origin":
      return "Enter the site address only, like https://example.com.";
    case "password":
      return "A password is required.";
    case "login_url":
      return "Use a login address on the same site.";
    case "standard_urls":
      return "Enter your username and three different addresses on this site. Leave out everything after ? or #.";
    case "login_selector":
      return "A selector does not parse.";
    case "login_incomplete":
      return "Enter the login URL and the password, submit and signed-in selectors.";
  }
}

const parses = (selector: string) => {
  try {
    document.createDocumentFragment().querySelector(selector);
    return true;
  } catch {
    return false;
  }
};

const credential = el<HTMLFormElement>("credential");
credential.addEventListener("change", (event) => {
  const input = event.target;
  if (!(input instanceof HTMLInputElement) || input.name !== "loginUrl") return;
  const site = credential.elements.namedItem("origin");
  const origin = originOf(input.value);
  if (
    site instanceof HTMLInputElement &&
    !site.value &&
    origin &&
    drivable(origin)
  )
    site.value = origin;
});

function requestSite(origin: string) {
  return browser.permissions.request({
    permissions: ["scripting"],
    origins: [matchPattern(origin)],
  });
}

credential.addEventListener("submit", (event) => {
  event.preventDefault();
  const form: HTMLFormElement = overlapCast(event.currentTarget);
  const result = entryFromForm(readForm(form), parses);
  if (!result.ok) {
    const invalid = form.elements.namedItem(result.field);
    if (invalid instanceof HTMLInputElement) invalid.focus();
    say(describe(result.error));
    return;
  }
  const allow = event.submitter === el("save-allow");
  const { entry } = result;
  if (allow && !entry.standard) {
    say("Complete the three standard form URLs or use Save credential.");
    return;
  }
  // The permission request must originate in this explicit button click.
  const permission = allow ? requestSite(entry.origin) : Promise.resolve(true);
  void permission
    .then(async (granted) => {
      if (!granted) return say("Site access declined. Nothing was saved.");
      await vault.putEntry(entry);
      form.reset();
      if (allow) return arm(entry.origin);
      say("Credential saved.");
      await render();
      el<HTMLSelectElement>("drive-origin").value = entry.origin;
    })
    .catch(() =>
      say("Could not finish setup. Check saved credentials and site access."),
    );
});

el("token-save").addEventListener("click", () => {
  const input = el<HTMLInputElement>("token");
  if (input.value.trim() === "") {
    say("Enter your server access token.");
    input.focus();
    return;
  }
  void settings
    .setToken(input.value)
    .then(() => {
      input.value = "";
      say("Session saved.");
      return render();
    })
    .catch(() => say("This browser cannot keep the session."));
});
el("token-clear").addEventListener("click", () => {
  void settings
    .clearToken()
    .then(() => {
      el<HTMLInputElement>("token").value = "";
      say("Session forgotten.");
      return render();
    })
    .catch(() => say("Could not forget the session. Try again."));
});

el("recovery-pin").addEventListener("click", () => {
  const field = el<HTMLTextAreaElement>("recovery-public");
  let jwk: JsonWebKey;
  try {
    jwk = JSON.parse(field.value);
  } catch {
    say("Paste the full recovery key, including the braces.");
    return;
  }
  void vault.setRecipient(jwk).then((pinned) => {
    say(
      pinned
        ? "Recovery key pinned."
        : "That is not a public RSA-OAEP key of 3072 bits or more.",
    );
    if (pinned) field.value = "";
    return render();
  });
});

el("recovery-create").addEventListener("click", () => {
  void createRecoveryKey().then(async (pair) => {
    await vault.setRecipient(pair.recipient.jwk);
    el<HTMLTextAreaElement>("recovery-private").value = JSON.stringify(
      pair.privateJwk,
    );
    el("recovery-private-field").hidden = false;
    say("Recovery key pinned. Save the private key now; it is not kept.");
    await render();
  });
});

el("drive-arm").addEventListener("click", () => {
  const origin = el<HTMLSelectElement>("drive-origin").value;
  if (origin === "") return;
  // The browser's own prompt, on this click and for this one origin.
  void requestSite(origin)
    .then((granted) =>
      granted ? arm(origin) : say("The browser did not grant that site."),
    )
    .catch(() => say("Could not confirm site access. Reload to check."));
});

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) void render();
});
bindProvider();
bindNavigation(kv);
bindLive(kv);
bindRecovery(vault, kv, requestSite, arm, say);
bindVaultAppNavigation(kv, say);

void render();
