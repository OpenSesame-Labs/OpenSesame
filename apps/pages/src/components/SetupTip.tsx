import { subscribeLocalBackupTarget } from "@opensesame/app-core/lib/backup-target-local.js";
import {
  rememberRecommendationMade,
  tipsMaySpeak,
} from "@opensesame/app-core/lib/guidance.js";
import { localNetworkFetchSeams } from "@opensesame/app-core/lib/local-network-fetch.js";
import {
  sessionTutorialsPaused,
  subscribeSessionTutorialsPaused,
} from "@opensesame/app-core/lib/tutorial-queue.js";
import { packEntry } from "@opensesame/vault-item-types";
import {
  type ContextType,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { Link, useLocation } from "react-router";
import { useComposition } from "../bindings/capabilities.js";
import { useConnectorRoads } from "../bindings/connector-roads.js";
import { backupFile, fileScope } from "../lib/backup-file-sync.js";
import { firstControl, keyboardIsIdle, landFocus } from "../lib/focus.js";
import {
  type SetupTopic,
  hasBackup,
  setupLink,
} from "../lib/setup-suggestions.js";
import { useGuidance } from "../lib/use-guidance.js";
import { useVault } from "../lib/vault/hooks.js";
import { guideSnapshotActive } from "../tutorial/guide-snapshot-active.js";
import { useSupportIfMounted } from "../tutorial/support-access.js";
import { IconKey } from "./IconKey.js";
import { IconArrowRight, IconX } from "./Icons.js";
import { SetupSession } from "./SetupTipSession.js";
import "./setup-tip.css";

// Share the device's existing answers with the recommendation tray.
function answer(topic: SetupTopic) {
  switch (topic) {
    case "backup":
      return "backups";
    case "checks":
      return "breach-checks";
    case "reset":
      return "password-reset";
    case "autofill":
      return "autofill";
    default:
      return `setup.${topic}`;
  }
}

function canSetUpAutofill() {
  return (
    import.meta.env.OPENSESAME_OPTIONAL_FEATURES !== false &&
    localNetworkFetchSeams.eligible() &&
    /Chrome\//.test(navigator.userAgent) &&
    !/Android|Mobile/.test(navigator.userAgent)
  );
}

type Props = {
  topic: SetupTopic;
  onOpen?: () => void;
  onDismiss?: () => void;
  missingType?: string | undefined;
  creating?: boolean;
};

/** Inline at the outcome that earned it. No arrival, timer, permission
 * request, or focus change. Only following or dismissing writes a preference. */
export function SetupTip(props: Props) {
  const session = useContext(SetupSession);
  const guidance = useGuidance();
  const paused = useSyncExternalStore(
    subscribeSessionTutorialsPaused,
    sessionTutorialsPaused,
    () => false,
  );
  const vault = useVault();
  if (
    !session ||
    vault.status !== "unlocked" ||
    !vault.tomb ||
    vault.guest ||
    vault.decoy ||
    paused ||
    !tipsMaySpeak(guidance) ||
    guidance.recommendations.includes(answer(props.topic))
  )
    return null;
  return <Candidate key={props.topic} {...props} session={session} />;
}

function useSetupLink(topic: SetupTopic) {
  const { status, plan } = useComposition();
  const roads = useConnectorRoads();
  const vault = useVault();
  const scope = topic === "backup" ? fileScope(vault) : null;
  const { state } = useLocation();
  const synced = useSyncExternalStore(
    backupFile.subscribe,
    () => scope !== null && backupFile.state(scope) === "synced",
  );
  const backup = useSyncExternalStore(
    subscribeLocalBackupTarget,
    () => topic === "backup" && hasBackup(),
  );
  const link =
    status === "ready" && plan
      ? setupLink(topic, plan, {
          hasLocalAI: "LanguageModel" in globalThis,
          canPair: topic === "autofill" && canSetUpAutofill(),
          backupConfigured: backup || synced,
          connectorsOpen: roads.pages,
        })
      : null;
  // The save reminder already links here. Keep a distinct Connections setup step.
  if (
    scope &&
    state?.saved &&
    link?.to === "/settings/integrations#integration-backups"
  )
    return null;
  return link;
}

function Candidate({
  topic,
  missingType,
  creating,
  onOpen,
  onDismiss,
  session,
}: Props & { session: NonNullable<ContextType<typeof SetupSession>> }) {
  const id = answer(topic);
  const support = useSupportIfMounted();
  const link = useSetupLink(topic);
  const [owner] = useState(() => Symbol());
  const [visible, setVisible] = useState(false);
  const eligible =
    link !== null &&
    !support?.view.open &&
    !support?.view.guideReserved &&
    !guideSnapshotActive(support?.view.guide ?? null);

  useEffect(() => {
    if (!eligible || document.hidden || !session.canTake(id, owner)) {
      setVisible(false);
      return;
    }
    let current = true;
    const show = () => {
      if (current && !document.hidden) setVisible(session.take(id, owner));
    };
    if (topic === "assist") {
      void session.checkModel().then((available) => {
        if (available) show();
      });
    } else show();
    return () => {
      current = false;
      session.release(owner);
    };
  }, [eligible, id, owner, session, topic]);

  if (!eligible || !visible) return null;
  // A catalog entry can point Settings to its switch. Never pass through
  // an unrecognized type, a field value or the identity of a saved item.
  const pack =
    topic === "types" && missingType ? packEntry(missingType) : undefined;
  const dismiss = () => {
    session.retire(id);
    setVisible(false);
    rememberRecommendationMade(id);
  };
  return (
    <span className="setup-tip" data-setup-topic={topic}>
      <Link
        to={link.to}
        state={{
          fromSetup: true,
          forCommands: topic === "assist",
          ...(pack && { setupType: pack.id, creating }),
        }}
        onClick={(event) => {
          // A modified click opens another tab or window. Leave this task
          // (including an open export sheet) just as the user left it.
          if (
            event.button !== 0 ||
            event.metaKey ||
            event.ctrlKey ||
            event.shiftKey ||
            event.altKey
          )
            return;
          dismiss();
          onOpen?.();
        }}
      >
        {pack ? `Set up the ${pack.title} item type` : link.label}
        <IconArrowRight size={14} />
      </Link>
      <IconKey
        small
        label="Don't show this suggestion again"
        onClick={(event) => {
          const parent = event.currentTarget.parentElement?.parentElement;
          dismiss();
          onDismiss?.();
          if (event.detail !== 0) return;
          requestAnimationFrame(() => {
            if (keyboardIsIdle() && !landFocus(firstControl(parent))) {
              landFocus(document.getElementById("command-bar-input"));
            }
          });
        }}
      >
        <IconX size={14} />
      </IconKey>
    </span>
  );
}
