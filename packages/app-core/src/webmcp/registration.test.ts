import { afterEach, describe, expect, it, vi } from "vitest";
import * as context from "./context.js";
import * as store from "./registration.js";
import { WEBMCP_TOOLS } from "./tools.js";

const { webmcpContext } = context;
const STATUS = "opensesame_status";
const HEALTH = "opensesame_health";
const SEARCH = "opensesame_vault_search";
const BOOT = [
  { name: STATUS, description: "status", scope: "boot" },
  { name: HEALTH, description: "health", scope: "boot" },
] as const;
const SESSION = [
  { name: SEARCH, description: "search", scope: "session" },
] as const;
const nameOf = (tool: { name: string }) => tool.name;
const snapshot = store.webmcpRegistrationSnapshot;
const registeredNames = () => snapshot().implemented.map(nameOf);

afterEach(() => {
  context.setWebMcpEditorKind(null);
  store.resetWebMcpRegistrationForTests();
});

describe("the WebMCP registration store", () => {
  it("starts with nothing registered and no source", () => {
    expect(snapshot()).toEqual({
      source: null,
      implemented: [],
      accepted: [],
      failures: [],
    });
    expect(store.isWebMcpToolExposed(STATUS)).toBe(false);
  });

  it("replaces a scope wholesale and keeps the other", () => {
    store.noteWebMcpRegistered("document", "boot", BOOT);
    store.noteWebMcpRegistered("document", "session", SESSION);
    expect(registeredNames()).toEqual([STATUS, HEALTH, SEARCH]);
    store.noteWebMcpRegistered("document", "boot", BOOT.slice(0, 1));
    expect(registeredNames()).toEqual([SEARCH, STATUS]);
    store.noteWebMcpUnregistered("session");
    expect(registeredNames()).toEqual([STATUS]);
  });

  it("exposes a tool only when a browser holds it and did not refuse it", () => {
    for (const source of [null, "navigator"] as const) {
      store.noteWebMcpRegistered(source, "boot", BOOT);
      expect(store.isWebMcpToolExposed(STATUS)).toBe(false);
    }
    for (const tool of BOOT) store.noteWebMcpAccepted(tool.name);
    expect(store.isWebMcpToolExposed(STATUS)).toBe(true);

    const failure = { name: STATUS, reason: "duplicate" };
    store.noteWebMcpFailure({ ...failure });
    expect(store.isWebMcpToolExposed(STATUS)).toBe(false);
    expect(store.isWebMcpToolExposed(HEALTH)).toBe(true);
    expect(snapshot().failures).toEqual([failure]);

    // A later successful registration of the same scope clears the failure.
    store.noteWebMcpRegistered("navigator", "boot", BOOT);
    store.noteWebMcpAccepted(STATUS);
    expect(snapshot().failures).toEqual([]);
    expect(store.isWebMcpToolExposed(STATUS)).toBe(true);
  });

  it("notifies subscribers on every change and lets them go", () => {
    const seen = vi.fn();
    const stop = store.subscribeWebMcpRegistration(seen);
    store.noteWebMcpRegistered("document", "boot", BOOT);
    store.noteWebMcpUnregistered("boot");
    expect(seen).toHaveBeenCalledTimes(2);
    stop();
    store.noteWebMcpRegistered("document", "boot", BOOT);
    expect(seen).toHaveBeenCalledTimes(2);
  });
});

describe("webmcpContext", () => {
  it("keeps settings, access, connections and identity on their own screens", () => {
    expect(webmcpContext("/settings/security", null)).toBe("settings");
    expect(webmcpContext("/access?view=grants", null)).toBe("access");
    expect(webmcpContext("/connections", null)).toBe("connections");
    expect(webmcpContext("/identity", null)).toBe("identity");
  });

  it("treats an account editor as its own surface, even on /vault/new", () => {
    for (const path of ["/vault/new/login", "/vault/new/account", "/vault/new"])
      expect(webmcpContext(path, null), path).toBe("login_form");
    expect(webmcpContext("/vault/abc/edit", "account")).toBe("login_form");
    expect(webmcpContext("/vault/new", "note")).toBe("vault");
    expect(webmcpContext("/vault", null)).toBe("vault");
    for (const path of ["/vault", "/vault?f=trash"])
      expect(webmcpContext(path, "account"), path).toBe("vault");
    expect(webmcpContext("/settings", "account")).toBe("settings");
  });
});

describe("sessionToolsFor", () => {
  it("maps every session tool onto at least one surface", () => {
    const session = WEBMCP_TOOLS.filter((tool) => tool.scope === "session");
    expect(new Set(Object.keys(context.SESSION_TOOL_CONTEXTS))).toEqual(
      new Set(session.map(nameOf)),
    );
  });

  it("does not put settings or vault catalog tools on the login form", () => {
    const names = context
      .sessionToolsFor(WEBMCP_TOOLS, "login_form")
      .map(nameOf);
    expect(names).toContain("opensesame_login_draft");
    expect(names).not.toContain("opensesame_settings_read");
    expect(names).not.toContain(SEARCH);
    expect(names).not.toContain("opensesame_connections_read");
  });
});

describe("editor kind seam", () => {
  it("notifies subscribers when the on-screen editor kind changes", () => {
    const seen = vi.fn();
    const stop = context.subscribeWebMcpEditorKind(seen);
    context.setWebMcpEditorKind("account");
    expect(context.getWebMcpEditorKind()).toBe("account");
    context.setWebMcpEditorKind("account");
    expect(seen).toHaveBeenCalledTimes(1);
    stop();
  });
});
