import type { BoundaryValue } from "@opensesame/os-domain";
import { JSDOM } from "jsdom";
import { describe, expect, it, vi } from "vitest";
import {
  pfBoard,
  pfControl,
  pfFill,
  pfLayout,
  pfMask,
  pfPresence,
  pfReadDom,
  pfSubmit,
  pfUnmask,
  pfWaitFor,
} from "./page-fns";

/** Evaluate a page function from its source inside a fresh page, as the browser does. */
function inPage(html: string) {
  const dom = new JSDOM(html, {
    runScripts: "outside-only",
    url: "https://rp.example/",
  });
  const call = <A extends BoundaryValue[], R>(
    fn: (...args: A) => R,
    ...args: A
  ) => {
    // SAFETY: the evaluated source is the page function's own text, so its type matches that signature.
    const body = dom.window.eval(`(${fn.toString()})`) as (...a: A) => R;
    return body(...args);
  };
  return { dom, call, doc: dom.window.document };
}

const FORM = `<body>
  <form id="f"><input id="a" type="password"/><input id="t" type="text"/>
  <input id="off" disabled/><input id="ro" readonly/><input id="cb" type="checkbox"/>
  <input id="h" type="hidden"/><input id="hid" style="display:none"/>
  <textarea id="ta"></textarea><button id="go" type="submit">Go</button></form>
  <div id="notfield"></div></body>`;
const RP = "https://rp.example";

describe("page functions are self-contained", () => {
  it("each one runs from its source text with nothing of this module in scope", async () => {
    const { call } = inPage(FORM);
    expect(call(pfFill, "#a", "x", RP)).toBe("ok");
    expect(call(pfPresence, "#a", "x", RP)).toBe("present");
    expect(call(pfLayout, RP)).toEqual(expect.any(String));
    expect(call(pfMask, ["#a"], RP)).toBe(1);
    expect(call(pfUnmask, RP)).toBe(1);
    expect(call(pfReadDom, [], RP)).toEqual(expect.any(String));
    expect(await call(pfWaitFor, "#a", 10, RP)).toBe("ok");
  });

  it("refuses all page operations in a document for another origin", async () => {
    const { call, doc } = inPage(FORM);
    const other = "https://other.example";
    expect(call(pfSubmit, "#go", other)).toBe("off_origin");
    expect(() => call(pfLayout, other)).toThrow("off_origin");
    expect(() => call(pfReadDom, [], other)).toThrow("off_origin");
    expect(() => call(pfMask, ["#a"], other)).toThrow("off_origin");
    expect(() => call(pfUnmask, other)).toThrow("off_origin");
    await expect(call(pfWaitFor, "#a", 10, other)).rejects.toThrow(
      "off_origin",
    );
    expect(doc.querySelectorAll("[data-opensesame-mask]")).toHaveLength(0);
  });
});

describe("pfFill", () => {
  it("checks the destination document's origin before touching a field", () => {
    const { call, doc } = inPage(FORM);
    const field = doc.querySelector<HTMLInputElement>("#a");
    const focus = vi.fn();
    field?.addEventListener("focus", focus);
    expect(call(pfFill, "#a", "secret", "https://other.example")).toBe(
      "off_origin",
    );
    expect(field?.value).toBe("");
    expect(focus).not.toHaveBeenCalled();
    expect(() =>
      call(pfPresence, "#a", "secret", "https://other.example"),
    ).toThrow("off_origin");
  });

  it("refuses if a focus handler moves the field into another document", () => {
    const { call, doc } = inPage(FORM);
    const field = doc.querySelector<HTMLInputElement>("#a");
    if (!field) throw new Error("no field");
    const other = new JSDOM("<body></body>", { url: "https://other.example" });
    field.addEventListener("focus", () =>
      other.window.document.body.append(field),
    );
    expect(() => call(pfFill, "#a", "secret", RP)).toThrow("off_origin");
    expect(field.value).toBe("");
  });

  it("rechecks that a focus handler did not make the field noneditable", () => {
    const { call, doc } = inPage(FORM);
    const field = doc.querySelector<HTMLInputElement>("#a");
    if (!field) throw new Error("no field");
    field.addEventListener("focus", () => {
      field.disabled = true;
    });
    expect(call(pfFill, "#a", "secret", RP)).toBe("no_such_field");
    expect(field.value).toBe("");
  });

  it("writes as a person would: through the setter, with input and change events", () => {
    const { call, doc, dom } = inPage(FORM);
    const heard: string[] = [];
    const field = doc.querySelector<HTMLInputElement>("#a");
    for (const type of ["input", "change"]) {
      field?.addEventListener(type, () => heard.push(`${type}:${field.value}`));
    }
    expect(call(pfFill, "#a", "s3cret", RP)).toBe("ok");
    expect(field?.value).toBe("s3cret");
    expect(heard).toEqual(["input:s3cret", "change:s3cret"]);
    expect(dom.window.document.activeElement).toBe(field);
  });

  it("fills a textarea", () => {
    const { call, doc } = inPage(FORM);
    expect(call(pfFill, "#ta", "note", RP)).toBe("ok");
    expect(doc.querySelector<HTMLTextAreaElement>("#ta")?.value).toBe("note");
  });

  it("refuses what is not a fillable field", () => {
    const { call } = inPage(FORM);
    for (const selector of [
      "#nothing",
      "#notfield",
      "#off",
      "#ro",
      "#cb",
      "#h",
      "#hid",
      "#go",
    ]) {
      expect(call(pfFill, selector, "x", RP), selector).toBe("no_such_field");
    }
  });

  it("answers invalid for a selector that does not parse", () => {
    const { call } = inPage(FORM);
    expect(call(pfFill, "###", "x", RP)).toBe("invalid");
  });
});

describe("pfPresence", () => {
  it("says present, absent and mismatch without returning the value", () => {
    const { call } = inPage(FORM);
    expect(call(pfPresence, "#a", "x", RP)).toBe("absent");
    call(pfFill, "#a", "right", RP);
    expect(call(pfPresence, "#a", "right", RP)).toBe("present");
    expect(call(pfPresence, "#a", "wrong", RP)).toBe("mismatch");
    expect(call(pfPresence, "#missing", "right", RP)).toBe("absent");
    expect(call(pfPresence, "#notfield", "right", RP)).toBe("absent");
    expect(call(pfPresence, "###", "right", RP)).toBe("invalid");
  });
});

describe("pfSubmit", () => {
  it("clicks a control and submits a form", () => {
    const { call, doc } = inPage(FORM);
    let submitted = 0;
    doc.querySelector("#f")?.addEventListener("submit", (e) => {
      e.preventDefault();
      submitted += 1;
    });
    expect(call(pfSubmit, "#go", RP)).toBe("ok");
    expect(call(pfSubmit, "#f", RP)).toBe("ok");
    expect(submitted).toBe(2);
    expect(call(pfSubmit, "#missing", RP)).toBe("no_such_element");
    expect(call(pfSubmit, "###", RP)).toBe("invalid");
  });
});

describe("pfReadDom", () => {
  it("drops every value, however it was set, and everything that is not content", () => {
    const html = `<body>
      <input id="a" type="password" value="attr-secret"/>
      <input id="b" type="text" value="typed-attr"/>
      <input id="s" type="submit" value="Send"/>
      <textarea id="ta">area-secret</textarea>
      <div id="shown">visible text</div>
      <div id="strip">stripped-text</div>
      <script>var token = "script-secret";</script>
      <style>.x { color: red }</style>
      <!-- comment-secret -->
    </body>`;
    const { call, doc } = inPage(html);
    call(pfFill, "#a", "live-secret", RP);
    call(pfFill, "#b", "live-typed", RP);
    const text = call(pfReadDom, ["#strip"], RP);
    for (const gone of [
      "attr-secret",
      "typed-attr",
      "area-secret",
      "stripped-text",
      "script-secret",
      "comment-secret",
      "live-secret",
      "live-typed",
      "color: red",
    ]) {
      expect(text, gone).not.toContain(gone);
    }
    expect(text).toContain("visible text");
    // A submit control's value is its label, not something typed.
    expect(text).toContain('value="Send"');
    // The page itself is untouched.
    expect(doc.querySelector<HTMLInputElement>("#a")?.value).toBe(
      "live-secret",
    );
    expect(doc.querySelector("script")).not.toBeNull();
  });

  it("bounds what it returns", () => {
    const { call } = inPage(
      `<body>${`<p>${"x".repeat(2_000)}</p>`.repeat(150)}</body>`,
    );
    expect(call(pfReadDom, [], RP).length).toBe(200_000);
  });

  it("skips a strip selector that does not parse", () => {
    const { call } = inPage(FORM);
    expect(call(pfReadDom, ["###", "#a"], RP)).toContain("<form");
  });
});

describe("pfMask and pfUnmask", () => {
  it("counts the selectors it covered, not the nodes, and takes the covers down", () => {
    const { call, doc } = inPage(
      '<body><input class="p"/><input class="p"/><input id="q"/></body>',
    );
    expect(call(pfMask, [".p", "#q", "#absent", "###"], RP)).toBe(2);
    expect(doc.querySelectorAll("[data-opensesame-mask]")).toHaveLength(3);
    const cover = doc.querySelector("[data-opensesame-mask]");
    expect(cover?.getAttribute("style")).toContain("position:fixed");
    expect(cover?.getAttribute("style")).toContain("pointer-events:none");
    expect(call(pfUnmask, RP)).toBe(3);
    expect(doc.querySelectorAll("[data-opensesame-mask]")).toHaveLength(0);
  });
});

describe("pfLayout", () => {
  it("changes when a control moves", () => {
    const { call, doc } = inPage(FORM);
    const before = call(pfLayout, RP);
    const field = doc.querySelector("#a");
    if (!field) throw new Error("no field");
    field.getBoundingClientRect = () => ({
      left: 10,
      top: 20,
      width: 100,
      height: 30,
      right: 110,
      bottom: 50,
      x: 10,
      y: 20,
      toJSON: () => ({}),
    });
    expect(call(pfLayout, RP)).not.toBe(before);
  });

  it("refuses a document with no window instead of reading its layout", () => {
    const { dom, doc } = inPage(FORM);
    const detached = doc.implementation.createHTMLDocument("");
    let read = false;
    detached.querySelectorAll = () => {
      read = true;
      return doc.querySelectorAll("#none");
    };
    // SAFETY: the evaluated source is pfLayout's own text, so its type matches that signature.
    const layout = dom.window.eval(`(document) => (${pfLayout.toString()})`)(
      detached,
    ) as typeof pfLayout;
    expect(() => layout(RP)).toThrow("off_origin");
    expect(read).toBe(false);
  });
});

describe("pfWaitFor", () => {
  it("resolves when the selector appears later, and times out when it does not", async () => {
    const { call, doc } = inPage("<body></body>");
    const waiting = call(pfWaitFor, "#late", 500, RP);
    setTimeout(() => {
      const el = doc.createElement("div");
      el.id = "late";
      doc.body.append(el);
    }, 10);
    expect(await waiting).toBe("ok");
    expect(await call(pfWaitFor, "#never", 20, RP)).toBe("timeout");
    expect(await call(pfWaitFor, "###", 20, RP)).toBe("invalid");
  });
});

describe("approved control readiness", () => {
  it("waits for an enabled field without changing ordinary presence checks", async () => {
    const { call, doc } = inPage(FORM);
    expect(await call(pfWaitFor, "#off", 0, RP)).toBe("ok");
    expect(await call(pfWaitFor, "#off", 0, RP, true)).toBe("timeout");
    const pending = call(pfWaitFor, "#off", 500, RP, true);
    doc.querySelector("#off")?.removeAttribute("disabled");
    expect(await pending).toBe("ok");
  });
  it("refuses a field that became a challenge and a disabled submit", () => {
    const { call } = inPage(
      '<input type="password" aria-label="Password" autocomplete="one-time-code"><button aria-disabled="true">Save</button>',
    );
    expect(
      call(pfFill, "input", "test", RP, {
        kind: "password",
        label: "Password",
      }),
    ).toBe("invalid");
    expect(call(pfSubmit, "button", RP, "Save")).toBe("invalid");
  });
});

describe("form semantics at the browser boundary", () => {
  const controls =
    "<input id=u autocomplete=username><input id=p type=password autocomplete=current-password><button id=go>Continue</button>";
  it("disambiguates only the saved same-page login", () => {
    const { call } = inPage(`<form method=post>${controls}</form>`);
    expect(call(pfControl, "#go", RP, ["#u", "#p"])).toEqual({
      kind: "button",
      label: "Continue",
      loginSubmit: true,
    });
    expect(call(pfControl, "#go", RP)).toEqual({
      kind: "button",
      label: "Continue",
    });
    expect(call(pfControl, "#go", RP, ["#p", "#u"])).toBeNull();
  });
  it.each([
    `<form>${controls}</form>`,
    `<form method=post action="/other">${controls}</form>`,
    `<form method=post>${controls}<input autocomplete=one-time-code></form>`,
    `<form method=post>${controls}<button>Other</button></form>`,
    `<form method=post>${controls.replace("current-password", "new-password")}</form>`,
  ])("stops when the generic button lacks sufficient evidence", (html) => {
    const { call } = inPage(html);
    expect(call(pfControl, "#go", RP, ["#u", "#p"])).toBeNull();
  });
  it("does not fill when the purpose changed after inference", () => {
    const { call } = inPage(
      '<input id=target type=password aria-label="Password" autocomplete=current-password>',
    );
    expect(
      call(pfFill, "#target", "synthetic", RP, {
        kind: "password",
        label: "Password",
        autocomplete: "new-password",
      }),
    ).toBe("invalid");
  });
});

describe("login helpers around a Continue button", () => {
  const form = (extra: string) =>
    `<form method="post"><input id=u autocomplete=username><input id=p type=password autocomplete=current-password>${extra}<button id=go>Continue</button></form>`;
  it.each(["Help", "Show password", "Hide password"])(
    "accepts %s only as a non-submit helper",
    (label) => {
      const { call } = inPage(form(`<button type="button">${label}</button>`));
      expect(call(pfControl, "#go", RP, ["#u", "#p"])).toMatchObject({
        loginSubmit: true,
      });
    },
  );
  it.each([
    "<button>Help</button>",
    '<button type="button">Verify identity</button>',
    '<button type="button" formaction="/other">Help</button>',
    "<input name=otp>",
  ])("blocks extra actions and challenges", (extra) => {
    expect(
      inPage(form(extra)).call(pfControl, "#go", RP, ["#u", "#p"]),
    ).toBeNull();
  });
});

describe("origin checks before observing controls", () => {
  for (const read of [pfBoard, pfControl]) {
    it(`rejects foreign origins in ${read.name} before querying the document`, () => {
      const { doc, call } = inPage('<button id="go">Go</button>');
      const queries = vi.spyOn(doc, "querySelectorAll");
      expect(
        call<[string, string], ReturnType<typeof read>>(
          read,
          "#go",
          "https://other.example",
        ),
      ).toBeNull();
      expect(queries).not.toHaveBeenCalled();
    });
  }
});
