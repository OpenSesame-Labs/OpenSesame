import { appendStatusNotice } from "@opensesame/app-core/lib/notices.js";
import { recoveryKeyOffered } from "@opensesame/app-core/lib/vault/pending-import.js";
import {
  setTimelineSharing,
  timelineDisclosure,
} from "../host/capability-artifacts.js";
import { gateIsPresent } from "../tutorial/gate-presence.js";

export function offerTelemetry(enable: () => Promise<string | null>) {
  const dialog = document.querySelector<HTMLDialogElement>(".boot-choice");
  const choice = dialog?.querySelector("input");
  if (!dialog?.showModal || !choice) return;
  if (!dialog.querySelector("strong")?.textContent) return;
  const show = window.setInterval(() => {
    if (gateIsPresent() || recoveryKeyOffered()) return;
    if (document.querySelector(".sheet, .drawer, dialog[open]")) return;
    window.clearInterval(show);
    choice.checked = false;
    const disclosure = dialog.querySelector("span");
    if (disclosure) disclosure.textContent = timelineDisclosure();
    dialog.showModal();
    dialog.onclose = () => {
      dialog.remove();
      if (dialog.returnValue !== "apply" || !choice.checked) return;
      void enable().then((failure) => {
        if (failure === null) setTimelineSharing(true);
        else
          appendStatusNotice({
            id: "telemetry",
            tone: "warn",
            title: "Usage reports stayed off",
            body: "Try again in Settings under Features.",
          });
      });
    };
  }, 250);
  return () => {
    window.clearInterval(show);
    if (dialog.open) dialog.close();
  };
}
