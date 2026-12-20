import type { Provider } from "@opensesame/app-core/lib/connections.js";
import type { DocLink } from "@opensesame/app-core/lib/doc-link.js";
import { announceGuideStateChange } from "@opensesame/app-core/tutorial/registry/state.js";
import { useEffect } from "react";
import { IconExternal } from "../../components/Icons.js";
import { StatusMark } from "../../components/StatusMark.js";
import { useOptionalGuideTarget } from "../../tutorial/registry/react.jsx";
import { BackupEnableSwitch, canBackupEnable } from "./BackupEnableSwitch.js";
import { ConnectorMark } from "./ConnectorMark.js";
import { GithubAppForgetButton } from "./GithubAppConfigRows.js";
import type { ConnectorTitleStatus } from "./SettingsPageStatus.js";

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
  const githubRef = useOptionalGuideTarget<HTMLDivElement>(
    provider.id === "github" ? "connections.github.backup" : undefined,
  );
  const pageRef = useOptionalGuideTarget<HTMLElement>("connections.page");
  // The status line is the page's own word that the connection is made; a
  // tour that walks connecting waits for it.
  const connected = status.tone === "ok";
  const completeRef = useOptionalGuideTarget<HTMLParagraphElement>(
    connected ? "connections.connect.complete" : undefined,
  );
  // `connections.page-connected` reads that target: say when it appears.
  useEffect(() => {
    if (connected) announceGuideStateChange();
  }, [connected]);
  return (
    <header className="conn-settings__head" ref={pageRef}>
      <ConnectorMark
        providerId={provider.id}
        displayName={provider.displayName}
        size={44}
      />
      <div className="conn-settings__title">
        <div className="conn-settings__name" ref={githubRef}>
          <h1>{provider.displayName}</h1>
          <StatusMark {...status} />
          {canBackupEnable(provider.id) ? (
            <BackupEnableSwitch
              providerId={provider.id}
              displayName={provider.displayName}
              showSetupHint={provider.id === "github"}
            />
          ) : null}
          {canForgetApp ? <GithubAppForgetButton /> : null}
        </div>
        <p ref={completeRef}>{sentence}</p>
      </div>
      {docs ? (
        <a
          className="btn btn--sm btn--ghost"
          href={docs.url}
          target="_blank"
          rel="noreferrer noopener"
          title={docs.label}
        >
          {docs.short} <IconExternal size={14} />
        </a>
      ) : null}
    </header>
  );
}
