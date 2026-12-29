import { expect, it } from "vitest";
import {
  hostedMagicLinkConfirmationHtml,
  magicLinkConfirmationHtml,
} from "../services/magic-link-confirmation.js";
import { renderAgentAuthClaimPage } from "../ui/agent-auth-pages.js";
import { approvalPage, approvalScript } from "../ui/approval-page.js";
import { hostAuthorizationPage } from "../ui/host-authorization-page.js";
import { renderHopPage, renderLoginPage } from "../ui/interaction-pages.js";
import { renderRendezvousLanding } from "../ui/rendezvous-pages.js";

const login = {
  uid: "id",
  csrfToken: "csrf",
  loginAction: "/login",
  publicUrl: "https://example.org",
};

function expectKeys(html: string, labels: string[]) {
  const keys = [...html.matchAll(/<(button|a)\b([^>]*)>(.*?)<\/\1>/gs)];
  const names = keys.map(([, , attrs, face]) => {
    const label = attrs?.match(/aria-label="([^"]+)"/)?.[1];
    expect(label).toBeTruthy();
    expect(attrs).toContain(`title="${label}"`);
    expect(attrs).toMatch(/class="[^"]*\b(go|icon-btn)\b/);
    expect(face).toMatch(
      /^<svg aria-hidden="true"[^>]*><path d="[^"]+"\/><\/svg>$/,
    );
    return label;
  });
  expect(names.sort()).toEqual(labels.sort());
}

it("keeps ceremony actions named and icon-only as the decision loads", () => {
  expectKeys(approvalPage, ["Verify decision", "Close"]);
  expectKeys(hostAuthorizationPage, ["Verify with passkey", "Cancel"]);
  expect(approvalScript).not.toContain("approve.textContent");
  expectKeys(renderAgentAuthClaimPage({ claimAttemptToken: "opaque" }), [
    "Confirm this agent",
  ]);
  expectKeys(magicLinkConfirmationHtml, ["Continue"]);
  expectKeys(hostedMagicLinkConfirmationHtml, ["Continue"]);
});

it("uses keys for sign-in commands and launcher links", () => {
  expectKeys(
    renderLoginPage({
      ...login,
      org: { lookupAction: "/org" },
      realm: { requestAction: "/realm" },
      ldap: { requestAction: "/ldap", slug: "example" },
      email: { requestAction: "/email" },
      byo: {
        startAction: "/start",
        redirectUri: "https://example.org/callback",
      },
    }),
    [
      "Continue with your organization",
      "Continue with your work email",
      "Sign in",
      "Email me a sign-in link",
      "Continue with your provider",
      "Start a session",
    ],
  );
  expectKeys(renderLoginPage({ ...login, principalId: "user" }), ["Continue"]);
  expectKeys(renderHopPage("/continue", "Redirecting"), ["Continue"]);
  expectKeys(
    renderRendezvousLanding({
      kindProse: "review",
      status: "pending",
      expiresAtISO: "2030-01-01T00:00:00Z",
      continuation: { mode: "launcher", url: "/launch" },
    }),
    ["Open in OpenSesame"],
  );
});

it("omits the resolved organization panel if none of its methods can submit", () => {
  const html = renderLoginPage({
    ...login,
    org: {
      lookupAction: "/org",
      methods: [{ kind: "saml", native: true, label: "SSO" }],
    },
  });
  expect(html).not.toContain("<h2>Your organization</h2>");
  expect(html).toContain('action="/org"');
});
