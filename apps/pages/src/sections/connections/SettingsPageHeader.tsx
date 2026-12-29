import type { Provider } from "@opensesame/app-core/lib/connections.js";
import type { DocLink } from "@opensesame/app-core/lib/doc-link.js";
import { resumeConnectorHandoff } from "@opensesame/app-core/lib/tutorial-queue.js";
import type { Flash } from "@opensesame/app-core/sections/connections/shared.js";
import { announceGuideStateChange } from "@opensesame/app-core/tutorial/registry/state.js";
import { useContext, useEffect } from "react";
import { IconExternal } from "../../components/Icons.js";
import { StatusMark } from "../../components/StatusMark.js";
import { useOptionalGuideTarget } from "../../tutorial/registry/react.jsx";
import { SupportContext } from "../../tutorial/support-context.js";
import { BackupEnableSwitch, canBackupEnable } from "./BackupEnableSwitch.js";
import { ConnectorMark } from "./ConnectorMark.js";
import { GithubAppForgetButton } from "./GithubAppConfigRows.js";
import type { ConnectorTitleStatus } from "./SettingsPageStatus.js";

/**
 * Binds `connections.connect.complete` to the element that says a connection
 * was made, while it does, and says so: `connections.page-connected` reads it.
 * A connector walk handed off to a provider's sign-in page resumes here.
 */
export function useConnectedTarget<T extends HTMLElement>(ok: boolean) {
  const support = useContext(SupportContext);
  const ref = useOptionalGuideTarget<T>(
    ok ? "connections.connect.complete" : undefined,
  );
  useEffect(() => {
    if (!ok) return;
    announceGuideStateChange();
    if (support)
      resumeConnectorHandoff(
        support.view().route,
        "Welcome back. The provider returned you here.",
      );
  }, [ok, support]);
  return ref;
}

/**
 * What the last action on a Connections page said. A flash that reports a
 * connection made is also a word a tour waits for: a first AI connection
 * lands on the list, and a provider that seals its configuration on this
 * device (AWS or GCP KMS) makes no connection for the header's status to show.
 */
export function ConnectionsFlash({ flash }: { flash: Flash | null }) {
  const ref = useConnectedTarget<HTMLSpanElement>(flash?.connected === true);
  if (!flash) return null;
  return (
    <span ref={ref}>
      <StatusMark tone={flash.tone} label={flash.text} />
    </span>
  );
}

export function SettingsPageHeader({
  provider,
  status,
  sentence,
  docs,
  canForgetApp,
}: {
  provider: Provider;
  status: ConnectorTitleStatus;
  sentence: string;
  docs: DocLink | null;
  canForgetApp: boolean;
}) {
  const pageRef = useOptionalGuideTarget<HTMLElement>("connections.page");
  // The status line is the page's own word that the connection is made; a
  // tour that walks connecting waits for it.
  const completeRef = useConnectedTarget<HTMLParagraphElement>(
    status.tone === "ok",
  );
  return (
    <header className="conn-settings__head" ref={pageRef}>
      <ConnectorMark
        providerId={provider.id}
        displayName={provider.displayName}
        size={44}
      />
      <div className="conn-settings__title">
        <div className="conn-settings__name">
          <h1>{provider.displayName}</h1>
          <StatusMark {...status} />
          {canBackupEnable(provider.id) ? (
            <BackupEnableSwitch
              providerId={provider.id}
              displayName={provider.displayName}
              showSetupHint={provider.id === "github"}
              guideTarget={
                provider.id === "github"
                  ? "connections.github.backup"
                  : undefined
              }
            />
          ) : null}
          {canForgetApp ? <GithubAppForgetButton /> : null}
        </div>
        <p ref={completeRef}>{sentence}</p>
      </div>
      {docs ? (
        <a
          className="icon-btn"
          aria-label={docs.short}
          href={docs.url}
          target="_blank"
          rel="noreferrer noopener"
          title={docs.label}
        >
          <IconExternal size={16} />
        </a>
      ) : null}
    </header>
  );
}
