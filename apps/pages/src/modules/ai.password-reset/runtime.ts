/**
 * `ai.password-reset` — the vault's reset mailboxes, and the check of the ones
 * a login names for a password-reset message, handed on to the existing
 * website password-reset ceremony. The panel and the scan load only after this
 * capability is approved. Login items read the mailbox items from the vault
 * and stay hidden until then.
 *
 * Egress: the one JMAP server a person named on a mailbox, through
 * `ctx.egress.fetch` under `PASSWORD_RESET_MAIL_PURPOSE`. The Host is asked
 * only for a rotation of an origin, never given a link or a message.
 * Only a person controlling an active reset can request a mail check.
 */

import { browserInference } from "@opensesame/app-core/lib/browser-inference.js";
import { PASSWORD_RESET_MAIL_PURPOSE } from "@opensesame/app-core/lib/capabilities/catalog-optional-services.js";
import type { CapabilityRuntime } from "@opensesame/app-core/lib/capabilities/runtime-contract.js";
import {
  loadModelProvider,
  resolveModelPlane,
} from "@opensesame/app-core/lib/model-provider.js";
import type { MailFetch } from "@opensesame/app-core/lib/password-reset/jmap.js";
import { evaluatePasswordResetReadiness } from "@opensesame/app-core/lib/password-reset/readiness.js";
import {
  VAULT_RESET_RUNS_KEY,
  listVaultResetRuns,
} from "@opensesame/app-core/lib/password-reset/vault-run-tracker.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { createElement } from "react";
import { installDeviceReader } from "../../sections/vault/DeviceReset.js";
import { createActivation } from "../activation.js";
import { ConnectedReview } from "./MailReview.js";
import { PasswordResetMailPanel } from "./panel.js";
import {
  createHostResetRunNoticeBridge,
  installPasswordResetRotationRelay,
} from "./rotation-relay.js";
import { createPasswordResetScan } from "./scan.js";
import { TakeoverPanel } from "./TakeoverPanel.js";
import { installPasswordResetVaultUiSeams } from "./vault-ui.js";

export const CAPABILITY = "ai.password-reset";

/** Matches `sectionCategory("feature-password-reset")`. */
export const PASSWORD_RESET_PANEL_CATEGORY = "features.feature-password-reset";

export const capabilityRuntime: CapabilityRuntime = {
  capability: CAPABILITY,
  async activate(ctx) {
    const activation = createActivation(ctx, CAPABILITY);
    await ctx.hydrate([VAULT_RESET_RUNS_KEY]);
    if (activation.disposed()) return activation.handle();
    const fetchMail: MailFetch = (url, init) =>
      ctx.egress.fetch(url, init, {
        capability: CAPABILITY,
        purpose: PASSWORD_RESET_MAIL_PURPOSE,
      });
    activation.register("settings-panel", {
      id: "password-reset-mail",
      label: "Password reset",
      category: PASSWORD_RESET_PANEL_CATEGORY,
      Panel: () => createElement(PasswordResetMailPanel, { fetchMail }),
      order: 10,
    });
    const checkMail = async (job: string) => {
      const state = vaultStore.getSnapshot();
      const tracked = () =>
        listVaultResetRuns().find(
          (r) =>
            r.scope === state.tomb &&
            r.runId === job &&
            (r.phase === "needs-you" || r.phase === "in-progress"),
        );
      const id = tracked()?.itemId;
      const login = state.items.find((item) => item.id === id);
      if (login?.kind !== "account" || !login.resetEmailId)
        throw new Error("No linked mailbox. Open your inbox.");
      const active = () =>
        !activation.disposed() &&
        vaultStore.getSnapshot().status === "unlocked" &&
        vaultStore.getSnapshot().tomb === state.tomb &&
        tracked()?.itemId === login.id &&
        vaultStore.getSnapshot().items === state.items;
      await createPasswordResetScan({
        active,
        items: () =>
          state.items.filter(
            (item) => item === login || item.id === login.resetEmailId,
          ),
        fetch: async (url, init) => {
          if (!active()) throw new Error("Reset ended");
          return ctx.egress.fetch(url, init, {
            capability: CAPABILITY,
            purpose: PASSWORD_RESET_MAIL_PURPOSE,
          });
        },
      }).scan();
    };
    activation.onDispose(
      installDeviceReader((device) =>
        createElement(ConnectedReview, { device, fetchMail }),
      ),
    );
    activation.register("background-job", {
      id: "password-reset-run-notices",
      start: createHostResetRunNoticeBridge().start,
    });
    activation.register("route", {
      id: "password-reset-takeover",
      path: "/runs/:runId",
      element: () => createElement(TakeoverPanel, { checkMail }),
      framed: true,
      order: 70,
    });
    activation.onDispose(installPasswordResetVaultUiSeams(ctx.vault));
    activation.onDispose(
      installPasswordResetRotationRelay({
        readiness: async () => {
          const verdict = await browserInference();
          const plane = resolveModelPlane(loadModelProvider(), verdict);
          return evaluatePasswordResetReadiness(
            ["ai.password-reset"],
            plane,
            ctx.vault.tomb,
          );
        },
      }),
    );
    return activation.handle();
  },
};
