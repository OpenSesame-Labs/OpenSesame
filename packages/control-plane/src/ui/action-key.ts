import { escapeHtml } from "../middleware/security-headers.js";

const paths = {
  next: "M4 12h16m-7-7 7 7-7 7",
  enter: "M14 3h6v18h-6M3 12h12m-5-5 5 5-5 5",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6",
  mail: "M2 5h20v14H2zM2 5l10 8 10-8",
  open: "M14 3h7v7M21 3 11 13M10 5H4v15h15v-6",
  confirm: "M4 12l5 5L20 6",
  key: "M12 12a5 5 0 1 1-2-2L17 3h4v4h-3v3h-3z",
  close: "M6 6l12 12M6 18 18 6",
};

export const keyStyles = `
.go-row{display:inline-flex;align-items:center;gap:.6rem;vertical-align:middle}
.go,.icon-btn{box-sizing:border-box;display:inline-grid;place-items:center;width:44px;height:44px;padding:0;flex:none;border-radius:0;vertical-align:middle}
`;

export function actionIcon(action: keyof typeof paths): string {
  return `<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[action]}"/></svg>`;
}

export function submitKey(
  action: keyof typeof paths,
  label: string,
  primary = false,
): string {
  const verb = escapeHtml(label);
  return `<span class="go-row"><button type="submit" class="go btn${primary ? " btn-primary" : ""}" aria-label="${verb}" title="${verb}">${actionIcon(action)}</button><span aria-hidden="true">${verb}</span></span>`;
}

export function verificationKeys(
  label: string,
  cancel: "Close" | "Cancel",
): string {
  const verb = escapeHtml(label);
  return `<div class="go-row"><button id="approve" class="go btn-primary" type="button" disabled aria-label="${verb}" title="${verb}">${actionIcon("key")}</button>
<span id="approve-verb" aria-hidden="true">${verb}</span>
<button id="cancel" class="icon-btn" type="button" aria-label="${cancel}" title="${cancel}">${actionIcon("close")}</button></div>`;
}
