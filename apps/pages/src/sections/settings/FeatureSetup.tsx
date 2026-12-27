import type { FeatureId } from "@opensesame/app-core/lib/capabilities/features.js";
import { settingsPath } from "@opensesame/app-core/lib/crumbs.js";
import type { EffectivePlan } from "@opensesame/capability-composition";
import { useEffect, useRef } from "react";
import {
  Link,
  useLocation,
  useNavigationType,
  useSearchParams,
} from "react-router";
import { useComposition } from "../../bindings/capabilities.js";
import { useConnectorRoads } from "../../bindings/connector-roads.js";
import { useContributions } from "../../bindings/contributions.js";
import { FormCommit } from "../../components/FormCommit.js";
import { IconArrowRight, IconShare } from "../../components/Icons.js";
import { useVaultShare } from "../../components/vault-share-seat.js";
import { landFocus } from "../../lib/focus.js";
import { featureSetup, providerSetup } from "../../lib/setup-suggestions.js";
import { useIdentityConfigured } from "../../lib/use-configured.js";
import { useVault } from "../../lib/vault/hooks.js";
import { useEnabledIdentityViews } from "../identity/identity-views.js";
import { providerTileItems } from "./provider-tile-items.js";
import { ResetSetupCheck } from "./ResetSetupCheck.js";

function focusProvider(group: Element | null | undefined) {
  // A chosen service can still need a repository. Its switch stays off
  // until then, but its setup page is already useful.
  landFocus(
    group?.querySelector(".conn-tile.is-on a[href]") ??
      group?.querySelector("[data-backup-choice] a[href]") ??
      group?.querySelector("a[href]"),
  );
}

/** A suggestion is an explicit jump to a control. Ordinary Settings visits,
 * Back and rail previews keep their normal landing. Never activate a switch. */
export function useSetupLanding() {
  const panel = useRef<HTMLElement>(null);
  const location = useLocation();
  const navigation = useNavigationType();
  useEffect(() => {
    if (
      import.meta.env.OPENSESAME_OPTIONAL_FEATURES === false ||
      navigation !== "PUSH" ||
      location.state?.fromSetup !== true
    )
      return;
    if (location.hash === "") {
      const target = panel.current?.querySelector(
        '.panel__head [role="switch"], .conn-tile a[href]',
      );
      if (
        target?.getAttribute("aria-checked") === "true" &&
        landFocus(
          panel.current?.querySelector(
            '[data-model-role="inference"], .reset-setup summary, #circle-new',
          ),
        )
      )
        return;
      landFocus(target);
    } else if (
      location.hash === "#integration-backups" ||
      location.hash === "#integration-password-reset"
    ) {
      focusProvider(panel.current?.querySelector(location.hash));
    }
  }, [location, navigation]);
  return panel;
}

/** Keep the goal on the switch itself, even before there are provider links. */
export function useSetupTitle(id: string, title: string) {
  const { state } = useLocation();
  const [params] = useSearchParams();
  if (import.meta.env.OPENSESAME_OPTIONAL_FEATURES === false) return title;
  if (id === "connections") {
    if (params.get("setup") === "backups")
      return "Connections for encrypted backups";
    if (params.get("setup") === "password-reset")
      return "Connections for password resets";
  }
  if (id === "support.local-ai") {
    if (state?.forCommands) return "On-device AI for commands";
    if (params.get("setup") === "password-reset")
      return "AI model for password changes";
  }
  if (id === "directory" && state?.forContacts)
    return "Directory for trusted contacts";
  return title;
}

/** Once a feature is available, offer its first usable action. Never
 * contact a service or install software from a suggestion. */
export function FeatureSetup(props: SetupProps) {
  // Each of these belongs to an optional feature; a core-only build has none.
  return import.meta.env.OPENSESAME_OPTIONAL_FEATURES === false ? null : (
    <OptionalSetup {...props} />
  );
}

type SetupProps = { feature: FeatureId; selected?: string | undefined };

function OptionalSetup({ feature, selected }: SetupProps) {
  const { plan, generation } = useComposition();
  if (!plan?.policyValid) return null;
  if (
    feature === "directory" &&
    plan.capabilities["enterprise.directory-provisioning"]?.approved
  )
    return <DirectorySetup />;
  if (feature === "payments" && plan.capabilities["wallet.spending"]?.approved)
    return <BudgetSetup />;
  if (
    selected === "sharing.live" &&
    plan.capabilities["sharing.live"]?.approved
  )
    return <LiveSetup />;
  if (feature === "autofill") return <AutofillSetup plan={plan} />;
  if (feature === "connections") return <ConnectionSetup plan={plan} />;
  if (canCheckReset(feature, plan))
    return <ResetSetupCheck key={generation} plan={plan} />;
  return null;
}

function canCheckReset(feature: FeatureId, plan: EffectivePlan) {
  return (
    feature === "password-reset" &&
    plan.capabilities["ai.password-reset"]?.approved &&
    plan.network.externalServices === "allow" &&
    !plan.conflicts.length
  );
}

function AutofillSetup({ plan }: { plan: EffectivePlan }) {
  if (
    !plan.capabilities["vault.browser-autofill"]?.approved &&
    !featureSetup(plan, "autofill")
  )
    return null;
  return (
    <p className="setup-tip">
      <a
        href="https://github.com/OpenSesame-Labs/OpenSesame/blob/main/apps/browser-extension-autofill/README.md#build-and-install"
        target="_blank"
        rel="noopener noreferrer"
      >
        Set up the Chrome extension and the OpenSesame app on this computer.
        Open the installation and pairing guide on GitHub.
      </a>
    </p>
  );
}

function ConnectionSetup({ plan }: { plan: EffectivePlan }) {
  const [params] = useSearchParams();
  const roads = useConnectorRoads();
  if (!roads.pages) return null;
  const group = params.get("setup");
  if (group !== "backups" && group !== "password-reset") {
    if (
      !plan.capabilities["connectors.external"]?.approved ||
      plan.conflicts.length ||
      plan.network.externalServices !== "allow"
    )
      return null;
    return (
      <SetupLink
        to={settingsPath("integrations")}
        label="Choose a service in Integrations"
      />
    );
  }
  const next = providerSetup(plan, group, roads.pages);
  if (!next) return null;
  const category = group === "backups" ? "backup_recovery" : "cua_runtime";
  if (!providerTileItems(category, roads.tile).some((tile) => tile.href))
    return null;
  return (
    <SetupLink
      to={next.to}
      label={
        group === "backups"
          ? "Choose a backup service"
          : "Choose a remote browser"
      }
    />
  );
}

function SetupLink({ to, label }: { to: string; label: string }) {
  return (
    <p className="setup-tip" aria-live="polite">
      <Link to={to} state={{ fromSetup: true }}>
        {label}
        <IconArrowRight size={14} />
      </Link>
    </p>
  );
}

function BudgetSetup() {
  const routes = useContributions("route");
  return routes.some((route) => route.id === "wallet") ? (
    <SetupLink
      to="/wallet/budgets?new"
      label="Create a spending limit in Wallet"
    />
  ) : null;
}

function LiveSetup() {
  const share = useVaultShare();
  const vault = useVault();
  if (!share || vault.status !== "unlocked" || vault.guest || vault.decoy)
    return null;
  return (
    <FormCommit
      label="Open live sharing"
      icon={<IconShare size={18} />}
      onClick={share.open}
    />
  );
}

function DirectorySetup() {
  const { state } = useLocation();
  const hosted = useIdentityConfigured();
  const views = useEnabledIdentityViews();
  if (hosted || !state?.forContacts || !views.includes("people")) return null;
  return (
    <p className="setup-tip">
      <Link to="/identity?view=people&action=new" state={{ forContacts: true }}>
        Add a person for your circle
        <IconArrowRight size={14} />
      </Link>
    </p>
  );
}
