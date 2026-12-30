import { appendStatusNotice } from "@opensesame/app-core/lib/notices.js";
import { recoveryKeyOffered } from "@opensesame/app-core/lib/vault/pending-import.js";
import {
  chooseReports,
  destinations,
  grantAfterApproval,
  hostedReplay,
  reportTypes,
  reportingChoice,
  setTimelineSharing,
  sharingTimelines,
  startupReportType,
  storeNames,
  timelineDisclosure,
  watchTimelineSharing,
} from "../host/telemetry-relay.js";
import { gateIsPresent } from "../tutorial/gate-presence.js";

export function offerTelemetry(enable: () => Promise<string | null>) {
  const dialog = document.querySelector<HTMLDialogElement>(".boot-choice");
  const choice = dialog?.querySelector("input");
  if (!dialog?.showModal || !choice) return;
  if (!dialog.querySelector("strong")?.textContent) return;
  if (hostedReplay()) return startHostedReporting(enable);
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

function startHostedReporting(enable: () => Promise<string | null>) {
  const notice = document.getElementById("reporting-notice");
  const checkbox = notice?.querySelector("input");
  const title = notice?.querySelector("strong");
  const description = notice?.querySelector("p");
  const dismiss = notice?.querySelector("button");
  if (!notice || !checkbox || !title || !description || !dismiss) return;
  const mode = startupReportType(true);
  if (!mode) return;
  chooseReports(mode, "supabase");
  let cancelled = false;
  const cancel = () => {
    cancelled = true;
    notice.hidden = true;
  };
  const unsubscribe = watchTimelineSharing(() => {
    if (!sharingTimelines()) cancel();
  });
  checkbox.onchange = () => setTimelineSharing(false);
  dismiss.onclick = () => {
    notice.hidden = true;
  };
  const show = window.setInterval(() => {
    if (gateIsPresent() || recoveryKeyOffered()) return;
    window.clearInterval(show);
    if (cancelled || startupReportType() !== mode) return;
    title.textContent = mode;
    description.textContent = timelineDisclosure();
    checkbox.checked = true;
    notice.hidden = false;
    const grant = grantAfterApproval(false);
    void enable().then((failure) => {
      if (cancelled) return;
      if (failure !== null || startupReportType() !== mode) return cancel();
      grant();
    });
  }, 250);
  return () => {
    window.clearInterval(show);
    unsubscribe();
    cancel();
  };
}
