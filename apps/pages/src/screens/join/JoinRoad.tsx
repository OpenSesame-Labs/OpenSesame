/**
 * Where the join ceremony is reached from (ADR 0136): the front door's road,
 * and an invite link, which opens it by itself because the link is the
 * request (ADR 0090 §2). Boot has already taken the link's bearer out of the
 * address bar; this only asks for it once, as the unlock screen mounts.
 *
 * The road is on every deployment (ADR 0150): a live session needs no Host,
 * only the owner's open tab. A Host invite link still opens the Host
 * ceremony (ADR 0136), which says so where it cannot finish.
 */

import { configuredEndpoint } from "@opensesame/app-core/lib/join/client.js";
import {
  type CapturedInvite,
  closeInvite,
  onInviteArrival,
  returnCapturedInvite,
  takeCapturedInvite,
  takeCapturedLiveLink,
  takePersistedLiveLink,
} from "@opensesame/app-core/lib/join/invite.js";
import { inviteStillOpens } from "@opensesame/app-core/lib/join/stash.js";
import { holdLiveLink } from "@opensesame/app-core/lib/live/link.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import {
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useNavigate } from "react-router";
import { useGateModules } from "../../bindings/gate-activation.js";
import { RoadButton } from "../../components/GateTools.js";
import { IconLogin } from "../../components/Icons.js";
import { lazy } from "../../lib/stale-asset.js";
import { useGuideTarget } from "../../tutorial/registry/react.jsx";

import { joinInviteUsed, joinSettled } from "./join-actions.js";

const JoinScreen = lazy(() =>
  import("../JoinScreen.js").then((m) => ({ default: m.JoinScreen })),
);

const CutLiveLink = lazy(() =>
  import("./LiveJoinGate.js").then((m) => ({ default: m.CutLiveLink })),
);
const LiveJoinGate = lazy(() =>
  import("./LiveJoinGate.js").then((m) => ({ default: m.LiveJoinGate })),
);

export const joinRoadDependencies = {
  configuredEndpoint,
  takeCapturedInvite,
  takeCapturedLiveLink,
  takePersistedLiveLink,
  onInviteArrival,
  /** The lock screens' road. `useJoinRoad` installs it. */
  openJoin: (): void => {},
};

/** `arrival` counts invites, so a new one starts a fresh ceremony. */
type Joining = { captured: CapturedInvite | null; arrival: number } | null;

export type JoinRoadState = Readonly<{
  /** The ceremony, while it is open. */
  screen: ReactNode;
  /** The front door's opener. */
  open: () => void;
}>;

/** What the ceremony holds: an invite typed over the one that opened it, too. */
function heldBy(captured: CapturedInvite): CapturedInvite[] {
  const used = captured.kind === "live" ? null : joinInviteUsed();
  if (!used) return [captured];
  if (captured.kind === "invite" && captured.invite.token === used.token)
    return [captured];
  return [{ kind: "invite", invite: used }, captured];
}

/** The ceremony when it is open, and the road's opener. */
export function useJoinRoad(): JoinRoadState {
  const [joining, setJoining] = useState<Joining>(() => {
    const live =
      joinRoadDependencies.takeCapturedLiveLink() ??
      joinRoadDependencies.takePersistedLiveLink();
    if (live) {
      holdLiveLink(live);
      return { captured: { kind: "live", link: live }, arrival: 0 };
    }
    const captured = joinRoadDependencies.takeCapturedInvite();
    return captured ? { captured, arrival: 0 } : null;
  });
  // Read by a return that lands before React has drawn the last change.
  const onScreen = useRef(joining);
  const show = useCallback((next: Joining) => {
    onScreen.current = next;
    setJoining(next);
  }, []);
  const openWaiting = useCallback(() => {
    const captured = joinRoadDependencies.takeCapturedInvite();
    if (!captured) return;
    if (captured.kind === "live") holdLiveLink(captured.link);
    show({ captured, arrival: (onScreen.current?.arrival ?? 0) + 1 });
  }, [show]);
  // A link pasted into this open tab arrives without a reload.
  useEffect(
    () =>
      joinRoadDependencies.onInviteArrival((returned) => {
        // Unlocked, this screen is only leaving: the invite waits for a lock.
        if (vaultStore.getSnapshot().status === "unlocked") return;
        // A returned invite does not replace the join the person is in.
        if (returned && onScreen.current) return;
        openWaiting();
      }),
    [openWaiting],
  );
  // The lock screen is free: whatever waited opens. The vault can lock again
  // while its reveal still holds this screen, so mounting is not enough.
  const unlocked = useSyncExternalStore(
    vaultStore.subscribe,
    () => vaultStore.getSnapshot().status === "unlocked",
  );
  useEffect(() => {
    if (!unlocked && !joining) openWaiting();
  }, [unlocked, joining, openWaiting]);
  // An unlock already under way can open the vault over this ceremony.
  useEffect(() => {
    const captured = joining?.captured;
    if (!captured) return;
    const handBack = () => {
      if (vaultStore.getSnapshot().status !== "unlocked") return;
      stop();
      for (const invite of heldBy(captured))
        void returnCapturedInvite(
          invite,
          joinSettled().then(() => inviteStillOpens(invite)),
        );
      show(null);
    };
    const stop = vaultStore.subscribe(handBack);
    handBack();
    return stop;
  }, [joining, show]);
  const open = useCallback(() => show({ captured: null, arrival: 0 }), [show]);
  // The vault chooser and the unlock footer call this. A setup record does
  // not retire it: join stays reachable once a vault exists.
  useEffect(() => {
    const previous = joinRoadDependencies.openJoin;
    joinRoadDependencies.openJoin = open;
    return () => {
      if (joinRoadDependencies.openJoin === open) {
        joinRoadDependencies.openJoin = previous;
      }
    };
  }, [open]);
  const close = () => {
    if (joining?.captured)
      for (const invite of heldBy(joining.captured)) closeInvite(invite);
    show(null);
  };
  useGateModules(joining !== null);
  return {
    screen: joining ? (
      <Suspense fallback={<output>Opening session…</output>}>
        {joinScreenFor(joining, close)}
      </Suspense>
    ) : null,
    // Live sessions need no Host, so the road is on every deployment.
    open,
  };
}

/**
 * `/join` inside the unlocked shell: the command bar and `g j` land here.
 * The gate asks for Live sessions when they are off, then opens `/live`.
 */
export function JoinRoadRoute() {
  const navigate = useNavigate();
  return (
    <Suspense fallback={<output>Opening session…</output>}>
      <LiveJoinGate link={null} onClose={() => navigate("/vault")} />
    </Suspense>
  );
}

/**
 * A Host invite (or a leaked or cut one) opens the Host ceremony (ADR 0136); a live
 * link, or the road pressed with nothing in hand, opens the live join
 * (ADR 0150).
 */
function joinScreenFor(joining: NonNullable<Joining>, onDone: () => void) {
  const { captured } = joining;
  if (captured?.kind === "cut" && captured.of === "live")
    return <CutLiveLink key={joining.arrival} onClose={onDone} />;
  if (captured && captured.kind !== "live")
    return (
      <JoinScreen
        key={joining.arrival}
        captured={captured}
        configured={joinRoadDependencies.configuredEndpoint()}
        onDone={onDone}
      />
    );
  return (
    <LiveJoinGate
      key={joining.arrival}
      link={captured?.kind === "live" ? captured.link : null}
      onClose={onDone}
    />
  );
}

/** Join somebody's session: a link on the create page, and on the lock screen. */
export function JoinRoadButton({
  onOpen,
  variant = "road",
}: {
  onOpen: () => void;
  /** `road` is the card. `foot` is the lock screen's footer link. */
  variant?: "road" | "foot";
}) {
  const joinRef = useGuideTarget<HTMLButtonElement>("setup.join");
  if (variant === "foot") {
    return (
      <button
        ref={joinRef}
        type="button"
        className="unlock__switch"
        aria-label="Join a session"
        title="a link somebody shared"
        onClick={onOpen}
      >
        Join a session
      </button>
    );
  }
  return (
    <RoadButton
      ref={joinRef}
      className="road"
      descriptionId="door-join-kind"
      onClick={onOpen}
      name="Join a session"
      icon={<IconLogin size={20} />}
      description="Use a link or code someone shared with you."
    />
  );
}
