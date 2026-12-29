import { setGuidanceMode } from "@opensesame/app-core/lib/guidance.js";
import { resolveGuideTargetElement } from "@opensesame/app-core/tutorial/registry/targets.js";
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { FormCommit } from "../../components/FormCommit.js";
import { IconPlay, IconSkip, IconSkipAll } from "../../components/Icons.js";
import { landFocus } from "../../lib/focus.js";

export type InlineOffer = Readonly<{
  host: HTMLElement;
  route: string;
  title: string;
  steps: number;
  start: () => void;
  dismiss: () => void;
}>;

export function FirstVisitInlineOffer({
  offer,
  body,
  onClose,
}: {
  offer: InlineOffer;
  body: string;
  onClose: () => void;
}) {
  const before = useRef<Element | null>(document.activeElement);
  useEffect(() => {
    const remember = (event: FocusEvent) => {
      if (event.target instanceof Element && !offer.host.contains(event.target))
        before.current = event.target;
    };
    document.addEventListener("focusin", remember);
    return () => document.removeEventListener("focusin", remember);
  }, [offer.host]);
  const finish = (action: () => void) => {
    if (offer.host.contains(document.activeElement)) {
      const target = offer.host.dataset.firstVisitReturn;
      const guide = target ? resolveGuideTargetElement(target) : null;
      const control = guide?.matches(
        "input:not(:disabled), button:not(:disabled)",
      )
        ? guide
        : guide?.querySelector("input:not(:disabled), button:not(:disabled)");
      if (!landFocus(control)) landFocus(before.current);
    }
    onClose();
    action();
  };
  return createPortal(
    <aside
      className="panel tutorial-invite"
      data-owns-escape=""
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        finish(offer.dismiss);
      }}
      aria-label={`${offer.title} walkthrough`}
      onFocusCapture={(event) => {
        if (
          event.relatedTarget instanceof Element &&
          !event.currentTarget.contains(event.relatedTarget)
        )
          before.current = event.relatedTarget;
      }}
    >
      <div className="panel__body">
        <p aria-live="polite" aria-atomic="true">
          <strong>{offer.title}</strong> <span>· {body}</span>
        </p>
        <FormCommit
          label="Start tutorial"
          icon={<IconPlay size={18} />}
          onClick={() => finish(offer.start)}
        >
          <div className="tutorial-invite__options">
            <button
              type="button"
              className="icon-btn"
              onClick={() => finish(offer.dismiss)}
              aria-label="Not now"
              title="Not now"
            >
              <IconSkip size={17} />
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={() =>
                finish(() => {
                  offer.dismiss();
                  setGuidanceMode("off");
                })
              }
              aria-label="Turn off tips"
              title="Turn off tips"
            >
              <IconSkipAll size={17} />
            </button>
          </div>
        </FormCommit>
      </div>
    </aside>,
    offer.host,
  );
}
