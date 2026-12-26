import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import vm from "node:vm";
import { JSDOM } from "jsdom";

const source = readFileSync(
  new URL("./verify-first-vault.mjs", import.meta.url),
  "utf8",
);
const startup = readFileSync(
  new URL("./verify-startup.mjs", import.meta.url),
  "utf8",
);

function sliceBraces(text, openAt) {
  let depth = 0;
  for (let i = openAt; i < text.length; i += 1) {
    if (text[i] === "{") depth += 1;
    else if (text[i] === "}") {
      depth -= 1;
      if (depth === 0) return text.slice(openAt, i + 1);
    }
  }
  throw new Error("unclosed brace");
}

function extractFunction(name) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start > 0, name);
  const open = source.indexOf("{", start);
  const params = source.slice(start + `function ${name}`.length, open);
  return `function ${name}${params}${sliceBraces(source, open)}`;
}

function loadSeal(html) {
  const dom = new JSDOM(html);
  const context = vm.createContext({
    document: dom.window.document,
    HTMLButtonElement: dom.window.HTMLButtonElement,
    Element: dom.window.Element,
  });
  vm.runInContext(
    `${extractFunction("passkeySealSaid")}\n${extractFunction("passkeyCreateFailed")}`,
    context,
  );
  return context;
}

const SEAL_HTML = `
  <p class="unlock__said">stale elsewhere</p>
  <form>
    <div class="unlock__seal-actions">
      <p class="unlock__said">already on the seal</p>
      <button aria-label="Create vault with passkey"></button>
    </div>
  </form>
`;

describe("passkeyCreateFailed", () => {
  it("ignores a stale line that is already beside the seal", () => {
    const page = loadSeal(SEAL_HTML);
    assert.equal(page.passkeySealSaid(), "already on the seal");
    assert.equal(page.passkeyCreateFailed("already on the seal"), false);
    assert.equal(page.passkeyCreateFailed(null), false);
  });

  it("ignores a leftover .unlock__said outside the seal", () => {
    const page = loadSeal(`
      <p class="unlock__said">left over from join</p>
      <div class="unlock__seal-actions">
        <button aria-label="Create vault with passkey"></button>
      </div>
    `);
    assert.equal(page.passkeySealSaid(), "");
    assert.equal(page.passkeyCreateFailed(""), false);
  });

  it("passes only after this attempt's line replaces the prior one", () => {
    const page = loadSeal(SEAL_HTML);
    const said = page.document.querySelector(
      ".unlock__seal-actions .unlock__said",
    );
    const button = page.document.querySelector("button");
    said.textContent = "Passkey was cancelled or timed out. Try again.";
    button.setAttribute("aria-busy", "true");
    assert.equal(
      page.passkeyCreateFailed("already on the seal"),
      false,
      "busy is not a settled failure",
    );
    button.setAttribute("aria-busy", "false");
    assert.equal(page.passkeyCreateFailed("already on the seal"), true);
  });
});

function extractCreateWrapper() {
  const marker = "(abortMs) => {";
  const start = source.indexOf(marker);
  assert.ok(start > 0);
  return source.slice(
    start,
    start +
      marker.length +
      sliceBraces(source, start + marker.length - 1).length -
      1,
  );
}

async function installCreateAbort(abortMs, hideAny) {
  const seen = [];
  const credentials = {
    create(options) {
      seen.push(options.signal);
      return new Promise((_resolve, reject) => {
        const fail = () =>
          reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
        if (options.signal?.aborted) {
          fail();
          return;
        }
        options.signal?.addEventListener("abort", fail, { once: true });
      });
    },
  };
  const context = vm.createContext({
    AbortController,
    AbortSignal: hideAny
      ? new Proxy(AbortSignal, {
          get(target, prop, receiver) {
            if (prop === "any") return undefined;
            return Reflect.get(target, prop, receiver);
          },
        })
      : AbortSignal,
    navigator: { credentials },
    Promise,
    setTimeout,
    clearTimeout,
  });
  const install = vm.runInContext(`(${extractCreateWrapper()})`, context);
  await install(abortMs);
  return { create: context.navigator.credentials.create, seen };
}

describe("armWebkitCreateAbort", () => {
  for (const hideAny of [true, false]) {
    const label = hideAny ? "without AbortSignal.any" : "with AbortSignal.any";

    it(`aborts when the page signal aborts ${label}`, async () => {
      const { create, seen } = await installCreateAbort(5_000, hideAny);
      const own = new AbortController();
      const pending = create({ signal: own.signal });
      assert.equal(seen[0].aborted, false);
      assert.notEqual(seen[0], own.signal);
      own.abort();
      await assert.rejects(pending, { name: "AbortError" });
      assert.equal(seen[0].aborted, true);
    });

    it(`still times out when the page signal stays open ${label}`, async () => {
      const { create, seen } = await installCreateAbort(30, hideAny);
      const own = new AbortController();
      const pending = create({ signal: own.signal });
      await assert.rejects(pending, { name: "AbortError" });
      assert.equal(own.signal.aborted, false);
      assert.equal(seen[0].aborted, true);
    });
  }
});

describe("verify-startup import road", () => {
  it("uses the exact accessible name", () => {
    assert.equal(startup.includes('"Import passwords"'), false);
    assert.ok(startup.includes('"Import passwords from a file"'));
    assert.ok(startup.includes("exact: true"));
  });
});
