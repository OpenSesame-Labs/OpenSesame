/**
 * Notifications glyph in the top status bar. Guest login that skipped
 * registered auth lands a claim-ceremony prompt here, and pages mirror their
 * standing trouble — Host down, Identity unreachable, a list that failed to
 * load — here instead of stacking banners above their own content.
 */

import { beginSignIn } from "@opensesame/app-core/lib/federation.js";
import {
  arrivalSurface,
  desktopRinging,
} from "@opensesame/app-core/lib/notice-toast.js";
import {
  type Notice,
  dismissNotice,
  listNotices,
  subscribeNoticeArrivals,
  subscribeNotices,
} from "@opensesame/app-core/lib/notices.js";
import { loadQueue } from "@opensesame/app-core/lib/queue.js";
import { routerSeam } from "@opensesame/app-core/lib/router-seam.js";
import {
  ADD_PROVIDER_ROUTE,
  chosenUpstream,
} from "@opensesame/app-core/lib/setup.js";
import { buildHealthReport } from "@opensesame/app-core/lib/vault/health.js";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Link } from "react-router";
import { useModalFocus } from "../lib/modal-focus.js";
import { tabAway } from "../lib/notice-desktop.js";
import { useVault } from "../lib/vault/hooks.js";
import { useGuideTarget } from "../tutorial/registry/react.jsx";
import { CeremonyShell } from "./CeremonyShell.js";
import { FormCommit } from "./FormCommit.js";
import { StatusNoticeCard } from "./StatusNoticeCard.js";

export { StatusNoticeCard } from "./StatusNoticeCard.js";

import { IconBell, IconLogin, IconShield, IconX } from "./Icons.js";

export const notificationsBarDependencies = {
  beginSignIn,
  chosenUpstream,
  openProviders: (): void => routerSeam.navigate(ADD_PROVIDER_ROUTE),
  useVault,
};

/**
 * `key` is the icon button the desktop statusline draws. `panel` is the same
 * sheet with no trigger of its own, for the phone's More menu: there is no
 * strip for a bell to sit on, and the sheet cannot be a child of the menu that
 * opened it — closing the menu would unmount it, and leaving the menu open
 * stacks two scrims and squeezes this one into a sliver at the bottom.
 */
export type NotificationsForm = "key" | "panel";

/**
 * What the bell is looking at: the notices, the health report, and the one
 * count over both. Shared rather than recomputed per form, so the phone's More
 * row and the desktop strip's key can never disagree — and so the health scan,
 * which walks every password, runs once per render rather than once per form.
 */
export type NoticesSnapshot = {
  notices: Notice[];
  health: ReturnType<typeof buildHealthReport>;
  queued: number;
  count: number;
};

export function useNotices(): NoticesSnapshot {
  const notices = useSyncExternalStore(subscribeNotices, listNotices);
  const { items } = notificationsBarDependencies.useVault();
  const health = buildHealthReport(items);
  const queued = loadQueue().length;
  const count = notices.length + queued + (health.findings.length > 0 ? 1 : 0);
  return { notices, health, queued, count };
}

/** Just the number, for a caller that draws no list. */
export function useNoticeCount(): number {
  return useNotices().count;
}

type BarProps = {
  form?: NotificationsForm;
  onClose?: () => void;
  /** Told whether the sheet is open, for a parent that would unmount it. */
  onReading?: (open: boolean) => void;
};

function NotificationsBarDefault({
  form = "key",
  onClose,
  onReading,
}: BarProps) {
  const { notices, health, queued, count } = useNotices();
  const [open, setOpen] = useState(form === "panel");
  useLayoutEffect(() => onReading?.(open), [onReading, open]);

  // An arrival that a toast or a desktop ring already announced does not also
  // open this sheet. Only one that nothing could show (the tab is away and
  // desktop is off) opens it, so the person finds it on their return.
  useEffect(() => {
    return subscribeNoticeArrivals((notice) => {
      if (notice.kind !== "status") return;
      if (notice.tone !== "err" && notice.tone !== "warn") return;
      if (arrivalSurface({ away: tabAway(), desktop: desktopRinging() }))
        return;
      setOpen(true);
    });
  }, []);
  const tutorialCount = notices.filter((notice) =>
    notice.id.startsWith("tutorial.queue."),
  ).length;
  const healthPending = health.findings.length > 0;
  const closeRef = useRef<HTMLButtonElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const close = useCallback(() => {
    setOpen(false);
    onClose?.();
  }, [onClose]);
  const healthRef = useGuideTarget<HTMLAnchorElement>("notifications.health");
  useModalFocus(open, sheetRef, closeRef, close);

  const label =
    count === 0
      ? "Notifications — none"
      : count === 1
        ? "Notifications — 1 pending"
        : `Notifications — ${count} pending`;

  return (
    <>
      {form === "panel" ? null : (
        <button
          type="button"
          className={
            count > 0 ? "cx__btn cx__btn--attn" : "cx__btn cx__btn--off"
          }
          aria-label={label}
          onClick={() => setOpen(true)}
        >
          <IconBell />
          <span className="cx__pip" aria-hidden="true" />
        </button>
      )}
      {open ? (
        <div className="sheet-layer">
          <button
            type="button"
            className="scrim"
            aria-label="Close"
            onClick={close}
          />
          <div
            ref={sheetRef}
            className="sheet"
            role="dialog"
            aria-label="Notifications"
            aria-modal="true"
          >
            <div className="sheet__head">
              <span className="sheet__mark" aria-hidden="true">
                <IconBell size={20} />
              </span>
              <div className="sheet__grow">
                <h2>Notifications</h2>
              </div>
              <button
                type="button"
                className="icon-btn"
                aria-label="Close"
                ref={closeRef}
                onClick={close}
                title="Close"
              >
                <IconX size={18} />
              </button>
            </div>
            <div className="sheet__body">
              {count === 0 ? <p className="hint">Nothing waiting.</p> : null}
              {tutorialCount > 1 ? (
                <FormCommit
                  label="Dismiss all tutorial reminders"
                  icon={<IconX size={18} />}
                  onClick={() => {
                    void import(
                      "@opensesame/app-core/lib/tutorial-queue.js"
                    ).then((m) => m.dismissQueuedTutorials());
                    closeRef.current?.focus();
                  }}
                />
              ) : null}
              {healthPending ? (
                <article className="notice-card notice-card--warn">
                  <h3>
                    <IconShield size={16} />
                    Password health
                  </h3>
                  <p>
                    {health.findings.length} of {health.scored} passwords need
                    attention.
                  </p>
                  <div className="actions">
                    <Link
                      ref={healthRef}
                      className="icon-btn"
                      aria-label="Review passwords"
                      title="Review passwords"
                      to="/vault/health"
                      onClick={close}
                    >
                      <IconShield size={17} />
                    </Link>
                  </div>
                </article>
              ) : null}
              {/* The claim prompt already lived in the ceremony's own sheet
                  and had all the ceremony's parts — a what-is statement, a
                  fact, a primary, a dismissal — it just hand-rolled them in a
                  one-off card. Same shape as every other ceremony now. Status
                  notices — the standing trouble pages mirror here instead of
                  stacking banners — keep their own tone-accented card. */}
              {notices.map((notice) =>
                notice.kind === "status" ? (
                  <StatusNoticeCard
                    key={notice.id}
                    notice={notice}
                    onOpen={close}
                    wordedTray
                  />
                ) : (
                  <CeremonyShell
                    key={notice.id}
                    ok={false}
                    top="Guest session"
                    name={notice.title}
                    facts={
                      notice.userCode
                        ? [{ key: "Consent code", value: notice.userCode }]
                        : []
                    }
                    primary={{
                      label: "Sign in to claim",
                      icon: <IconLogin size={18} />,
                      onClick: () => {
                        const upstream =
                          notificationsBarDependencies.chosenUpstream();
                        if (upstream) {
                          void notificationsBarDependencies.beginSignIn(
                            upstream,
                          );
                          return;
                        }
                        notificationsBarDependencies.openProviders();
                        close();
                      },
                    }}
                    secondary={{
                      label: "Dismiss",
                      onClick: () => dismissNotice(notice.id),
                    }}
                  >
                    <p className="hint">{notice.body}</p>
                  </CeremonyShell>
                ),
              )}
              {queued > 0 ? (
                <p className="hint">
                  {queued} staged action{queued === 1 ? "" : "s"}
                </p>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}

export const notificationsBarSeams = {
  NotificationsBar: NotificationsBarDefault,
};

export function NotificationsBar(props: BarProps = {}) {
  const Impl = notificationsBarSeams.NotificationsBar;
  return <Impl {...props} />;
}
