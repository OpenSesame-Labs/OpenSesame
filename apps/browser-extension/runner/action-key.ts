const save = "M4 3h12l5 5v13H3V3h1 M7 3v6h9V3 M7 21v-8h10v8";
const remove = "M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7";
const cancel = "M6 6l12 12M18 6L6 18";
const stop = "M5 5h14v14H5z";
const approve = "M12 2l9 4v6q0 6-9 10-9-4-9-10V6z M8 12l3 3 5-6";
const check = "M4 12l5 5L20 6";
const retry = "M3 11a9 9 0 1 1 2 7M3 4v7h7";
const search = "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6";

const icons = {
  "Save address": save,
  Retry: retry,
  "Save vault app": save,
  "Save session": save,
  "Forget session": remove,
  "Pin key": "M8 3h8M9 3v7l-4 5h14l-4-5V3M12 15v7",
  "Create key":
    "M10 14a4 4 0 1 1-8 0 4 4 0 1 1 8 0h12m-3 0v4m-4-4v3M17 2v7m-3.5-3.5h7",
  "Save credential": save,
  "Save and allow this site for 30 minutes":
    "M12 3H3v18h9M7 3v6h5M14 7v5l4 2M13 3a9 9 0 0 1 0 18",
  "Find sign-in options": search,
  "Check route": search,
  "Correct route": "M4 16L17 3l4 4L8 20l-5 1zM14 6l4 4",
  "Forget routes": remove,
  "Forget guide steps": remove,
  "Start guide": "M6 3l15 9-15 9z",
  "End guide": stop,
  "Allow this site": approve,
  "Request reset email": "M2 5h20v14H2zM2 5l10 8L22 5",
  "Allow site access": approve,
  "I verified the account": check,
  "I restored access": check,
  Stop: stop,
  Remove: remove,
  Recover: "M3 11a9 9 0 1 1 2 7M3 4v7h7M12 7v5l4 2",
  "Check next page": retry,
  "Remember these steps": save,
  "Use page and remember steps": save,
  "Use page once": "M3 12h17M13 5l7 7-7 7",
  "Confirm and save": save,
  "Do not save": cancel,
  Discard: cancel,
  Cancel: cancel,
};

export type Action = keyof typeof icons;

export function actionKey(button: HTMLButtonElement, label: Action) {
  button.classList.add("icon-btn");
  button.setAttribute("aria-label", label);
  button.title = label;
  const doc = button.ownerDocument;
  const ns = "http://www.w3.org/2000/svg";
  const svg = doc.createElementNS(ns, "svg");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "18");
  svg.setAttribute("height", "18");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  const path = doc.createElementNS(ns, "path");
  path.setAttribute("d", icons[label]);
  svg.append(path);
  button.append(svg);
}

function isAction(label: string): label is Action {
  return Object.hasOwn(icons, label);
}

export function mountKeys(doc: Document) {
  for (const button of doc.querySelectorAll<HTMLButtonElement>(
    "button[aria-label]",
  )) {
    const label = button.getAttribute("aria-label");
    if (label && isAction(label)) actionKey(button, label);
  }
}
