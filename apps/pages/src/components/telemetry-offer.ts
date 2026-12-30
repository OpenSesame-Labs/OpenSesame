import { appendStatusNotice } from "@opensesame/app-core/lib/notices.js";
import { recoveryKeyOffered } from "@opensesame/app-core/lib/vault/pending-import.js";
import {
  chooseReports,
  destinations,
  grantAfterApproval,
  reportTypes,
  reportingChoice,
  storeNames,
  timelineDisclosure,
} from "../host/telemetry-relay.js";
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
    const reports = dialog.querySelector<HTMLSelectElement>(
      "select[name=reports]",
    );
    const storage = dialog.querySelector<HTMLSelectElement>(
      "select[name=storage]",
    );
    if (!disclosure || !reports || !storage) return;
    for (const name of reportTypes) reports.add(new Option(name, name));
    for (const id of destinations())
      storage.add(new Option(storeNames[id], id));
    reports.value = reportingChoice().mode;
    storage.value = reportingChoice().store;
    storage.disabled = storage.length < 2;
    const update = () => {
      chooseReports(reports.value, storage.value);
      disclosure.textContent = timelineDisclosure();
    };
    reports.onchange = storage.onchange = update;
    update();
    dialog.showModal();
    dialog.onclose = () => {
      dialog.remove();
      if (dialog.returnValue !== "apply" || !choice.checked) return;
      const grant = grantAfterApproval();
      void enable().then((failure) => {
        if (failure === null) grant();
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
