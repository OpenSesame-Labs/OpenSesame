import { GATE_GOALS } from "./gate-goals.js";
import type { GuideGoalDescriptor, HelpTopic } from "./goals.js";
import { sessionGuide } from "./session-guide.js";

/**
 * Goals for the gates (`gate-goals.ts`, started from the help key each screen
 * draws, ADR 0166) and for the account menu and the sign-in rows it leads to.
 */
export const SETUP_GOALS: readonly GuideGoalDescriptor[] = [
  ...GATE_GOALS,
  // Core: the account's rows are always-on `identity.federation` (ADR 0140 D10).
  {
    id: "identity.account-factors",
    title: "Add a passkey or authenticator app to your account",
    requires: ["identity.connected"],
    // Offered where the rows are, not on every route (the context budget).
    routes: ["/settings"],
    guide: [
      "guide/1",
      'goal "identity.account-factors"',
      'say "Account passkeys and authenticator apps verify your sign-in. Use a vault key to unlock the vault."',
      'wait state "vault.unlocked" is=true timeout=60000',
      'navigate "/settings/security"',
      'wait route "/settings/security" timeout=15000',
      'focus "settings.account-factors" "Select Add beside Account passkey or Account authenticator app. Select Remove to remove a method." side=bottom',
      'wait target "settings.account-factors" event=ready timeout=60000',
      "end",
    ].join("\n"),
  },
  {
    id: "identity.sign-in",
    title: "Sign in to OpenSesame",
    routes: ["/identity"],
    get guide() {
      return sessionGuide([
        "guide/1",
        'goal "identity.sign-in"',
        'say "Signing in is optional for saving passwords. You still unlock your vault separately."',
        'wait state "vault.unlocked" is=true timeout=60000',
        'focus "shell.account" "Open the account menu. Select Sign in or, if already signed in, Add an account." side=bottom',
        'wait target "shell.account" event=activate timeout=30000',
        'success "Choose how to sign in. Complete any verification on the sign-in page, then return here."',
        "end",
      ]);
    },
  },
  {
    id: "identity.sign-out",
    title: "Sign out of this device",
    routes: [],
    requires: ["account.signed-in"],
    get guide() {
      return sessionGuide([
        "guide/1",
        'goal "identity.sign-out"',
        'say "Signing out ends the account session on this device and locks the vault. Locking the vault alone keeps you signed in."',
        'wait state "vault.unlocked" is=true timeout=60000',
        'focus "shell.account" "Open the account menu and select Sign out." side=bottom',
        'wait target "shell.account" event=activate timeout=30000',
        'success "The unlock screen says you are signed out. Sign in again from the user menu, or continue as a guest."',
        "end",
      ]);
    },
  },
  {
    id: "identity.switch-account",
    title: "Sign in with another account",
    routes: [],
    requires: ["account.signed-in"],
    get guide() {
      return sessionGuide([
        "guide/1",
        'goal "identity.switch-account"',
        'say "Switching signs you out and starts a new sign-in. For a different Google account, first sign out at shoo.dev/me."',
        'wait state "vault.unlocked" is=true timeout=60000',
        'focus "shell.account" "Open the account menu and choose Switch account." side=bottom',
        'wait target "shell.account" event=activate timeout=30000',
        'success "Choose the account to sign in with from the user menu."',
        "end",
      ]);
    },
  },
  {
    id: "vault.second-step.code",
    title: "Email and text codes",
    routes: [],
    requires: ["signin-service.configured", "vault.key-enrolled"],
    guide: [
      "guide/1",
      'goal "vault.second-step.code"',
      'say "Email and text codes require a sign-in service. Keep an authenticator app or passkey as a backup."',
      'wait state "vault.unlocked" is=true timeout=60000',
      'navigate "/settings/security"',
      'wait route "/settings/security" timeout=15000',
      'focus "settings.second-step.email" "Choose email or text. Enter the code you receive to confirm your choice." side=bottom',
      'wait target "settings.second-step.email" event=ready timeout=60000',
      "end",
    ].join("\n"),
  },
];

/**
 * What the unlock screen and setup answer to a question about them, beside
 * the tour each one has where its screen can start it (ADR 0166).
 */
export const SETUP_HELP: readonly HelpTopic[] = [
  {
    id: "help.unlock",
    title: "How do I unlock the vault?",
    answer:
      "Use your password, passkey or PIN. If you’re locked out, select Recovery key and enter your saved key. Signing in alone won’t open your vault.",
    routes: ["/unlock"],
    goal: "gate.unlock",
    keywords: [
      "unlock",
      "open",
      "locked",
      "master password",
      "pin",
      "passkey",
      "get in",
      "sign in",
    ],
  },
  {
    id: "help.setup",
    title: "Which setup should I choose?",
    answer:
      "Choose Default for passwords. Minimal leaves passwords off. Full turns on everything. Choose Custom to pick features or sign-in providers. You can use your vault without an account.",
    routes: ["/setup"],
    goal: "gate.setup.choose",
    keywords: [
      "setup",
      "set up",
      "first run",
      "minimal",
      "custom",
      "full",
      "operator",
      "allowlist",
      "who can sign in",
      "sign-in providers",
      "join",
      "new device",
      "install",
    ],
  },
];

export { SHELL_GOALS } from "./shell-goals.js";
