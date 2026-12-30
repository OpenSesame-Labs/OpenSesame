// @vitest-environment jsdom
import { expect, it } from "vitest";
import { pfHandoff } from "./handoff";
import { liveMenu } from "./live-menu";
import { pfFormReader, pfStandard } from "./standard-page";

it.each([
  ["", "Verify you are human"],
  ["", "Security check"],
  ["", "reCAPTCHA"],
  ['<iframe title="CAPTCHA"></iframe>', ""],
  ["<div data-sitekey='key'></div>", ""],
])("halts on a verification boundary %s %s", (html, text) => {
  document.body.innerHTML = `<form method=post><input type=password autocomplete=current-password></form>${html}`;
  Object.defineProperty(document.body, "innerText", {
    value: text,
    configurable: true,
  });
  expect(liveMenu(location.origin)).toBe("stop");
  pfFormReader();
  expect(pfStandard(location.href, "login")).toBe("stop");
  expect(pfHandoff(location.origin)).toBe("verification");

  // The submitted form can stay visible underneath a new challenge.
  const submitter = document.createElement("button");
  document.querySelector("form")!.append(submitter);
  Object.defineProperty(submitter, Symbol.for("opensesame.pendingLogin"), {
    value: true,
  });
  submitter.checkVisibility = () => true;
  expect(pfHandoff(location.origin)).toBe("verification");
});

it("stops for a code prompt without treating it as a confirmed second factor", () => {
  document.body.innerHTML =
    "<form method=post><input type=password autocomplete=current-password></form><input autocomplete=one-time-code>";
  Object.defineProperty(document.body, "innerText", {
    value: "",
    configurable: true,
  });
  pfFormReader();
  expect(liveMenu(location.origin)).toBe("stop");
  expect(pfStandard(location.href, "login")).toBe("stop");
  expect(pfHandoff(location.origin)).toBe("provider");
});

it("does not inspect a menu outside its granted origin", () => {
  expect(liveMenu("https://elsewhere.example")).toBe("stop");
});
