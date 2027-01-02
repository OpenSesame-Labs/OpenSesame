/** @vitest-environment jsdom */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useLayoutEffect, useState } from "react";
import * as router from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { UpLink } from "../components/UpLink.js";
import { runCommand } from "./keymap-commands.js";
import { type Ascend, AscendProvider, usePaneTrail } from "./pane-trail.js";
import { vaultPane } from "./vault-list-path.js";

const { BrowserRouter, MemoryRouter } = router;

type Handle = {
  ascend: Ascend;
  go: (to: string) => void;
  back: () => void;
  at: () => string;
  type: () => string;
  close: () => void;
  remount: () => void;
};

/** Mounts the hook where a phone's vault would, and hands back its controls. */
function mount(
  entries: string[],
  basename?: string,
  onList?: (ascend: Ascend) => void,
): Handle {
  const handle: Handle = {
    ascend: () => undefined,
    go: () => undefined,
    back: () => undefined,
    at: () => "",
    type: () => "",
    close: () => undefined,
    remount: () => undefined,
  };
  function Probe() {
    const { pathname, search, hash } = router.useLocation();
    const navigate = router.useNavigate();
    const type = router.useNavigationType();
    const pane = vaultPane(pathname, new URLSearchParams(search));
    const ascend = usePaneTrail(pane);
    useLayoutEffect(() => {
      if (pane === "list") onList?.(ascend);
    }, [ascend, pane]);
    handle.ascend = ascend;
    handle.go = (to) => navigate(to);
    handle.back = () => navigate(-1);
    handle.at = () => pathname + search + hash;
    handle.type = () => type;
    return onList ? <p>{pathname + search}</p> : null;
  }
  function Workspace() {
    const [version, setVersion] = useState(0);
    handle.remount = () => setVersion((value) => value + 1);
    return <Probe key={version} />;
  }
  if (basename) {
    const prefix = basename === "/" ? "" : basename;
    window.history.replaceState(null, "", prefix + entries[0]);
  }
  const workspace = <Workspace />;
  const view = render(
    basename ? (
      <BrowserRouter basename={basename}>{workspace}</BrowserRouter>
    ) : (
      <MemoryRouter initialEntries={entries}>{workspace}</MemoryRouter>
    ),
  );
  handle.close = view.unmount;
  return handle;
}

const run = (fn: () => void) => act(async () => fn());

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

function jump(vault: Handle, section: string) {
  runCommand(`section.${section}`, {
    event: { target: document.body },
    steps: 1,
    hadCount: false,
    navigate: vault.go,
    showHelp: () => undefined,
  });
}

/** Retain a real native traversal target until the test releases its task. */
function retainNativePop() {
  const go = window.history.go.bind(window.history);
  let target = 0;
  vi.spyOn(window.history, "go").mockImplementation((delta = 0) => {
    target = window.history.length + delta;
  });
  return () => go(target - window.history.length);
}

function queueSettings(
  vault: Handle,
  change?: () => void,
  list = "/vault?f=all",
) {
  act(() => {
    vault.ascend("list", list);
    jump(vault, "settings");
    change?.();
  });
}

async function openItem(vault = mount(["/vault"], "/")) {
  await run(() => vault.go("/vault?f=all"));
  await run(() => vault.go("/vault/a?f=all"));
  return vault;
}

it("takes a second Back as soon as the pane it returned to is drawn", async () => {
  // The second press arrives during layout, before Preact runs passive effects.
  let climbing = false;
  const vault = mount(["/vault"], "/", (ascend) => {
    if (climbing) ascend("tree", "/vault");
  });
  await openItem(vault);
  climbing = true;
  await run(() => vault.ascend("list", "/vault?f=all"));
  expect(await screen.findByText("/vault")).toBeTruthy();
});

describe("usePaneTrail", () => {
  it("does not queue two climbs from the same rendered entry", async () => {
    const vault = await openItem(mount(["/", "/vault"]));
    await run(() => {
      vault.ascend("list", "/vault?f=all");
      vault.ascend("list", "/vault?f=all");
    });
    expect(vault.at()).toBe("/vault?f=all");
    await run(() => vault.back());
    expect(vault.at()).toBe("/vault");
  });

  it("executes the latest explicit section jump after the pending pane arrives", async () => {
    const vault = await openItem(mount(["/", "/vault"]));
    await run(() => {
      vault.ascend("list", "/vault?f=all");
      vault.ascend("list", "/vault?f=all");
      jump(vault, "vault");
      jump(vault, "settings");
    });
    expect(vault.at()).toBe("/settings");
    await run(() => vault.back());
    expect(vault.at()).toBe("/vault?f=all");
  });

  it("does not let an unknown section replace a valid queued jump", async () => {
    const vault = await openItem(mount(["/vault"]));
    await run(() => {
      vault.ascend("list", "/vault?f=all");
      jump(vault, "settings");
      jump(vault, "unknown");
    });
    expect(vault.at()).toBe("/settings");
  });

  it("holds the latest jump before native POP, then preserves ordinary Back", async () => {
    const vault = await openItem();
    act(() => {
      vault.ascend("list", "/vault?f=all");
      jump(vault, "vault");
      jump(vault, "settings");
      expect(vault.at()).toBe("/vault/a?f=all");
      expect(window.location.pathname).toBe("/vault/a");
    });
    await waitFor(() => expect(vault.at()).toBe("/settings"));
    await run(() => vault.back());
    await waitFor(() => expect(vault.at()).toBe("/vault?f=all"));
  });

  it.each([
    ["holds a jump arriving between native POP and React's arrival", false],
    [
      "acknowledges native POP even when a push replaces that React arrival",
      true,
    ],
  ] as const)("%s", async (_, replaceArrival) => {
    const vault = await openItem();
    const onPop = () => {
      if (replaceArrival) vault.go("/vault?f=secret");
      jump(vault, "settings");
    };
    window.addEventListener("popstate", onPop, { once: true });
    try {
      await run(() => vault.ascend("list", "/vault?f=all"));
      await waitFor(() => expect(vault.at()).toBe("/settings"));
    } finally {
      window.removeEventListener("popstate", onPop);
    }
  });

  it("cancels a queued jump when its workspace unmounts", async () => {
    const vault = await openItem();
    queueSettings(vault, vault.close);
    const replacement = mount(["/vault/a?f=all"], "/");
    await waitFor(() => expect(replacement.at()).toBe("/vault?f=all"));
    await run(() => jump(replacement, "settings"));
    expect(replacement.at()).toBe("/settings");
  });

  it("waits for actual POP despite an intervening same-workspace push", async () => {
    const vault = await openItem();
    const release = retainNativePop();
    queueSettings(vault);
    await run(() => vault.go("/vault?f=secret"));
    expect(vault.at()).toBe("/vault?f=secret");
    release();
    await waitFor(() => expect(vault.at()).toBe("/settings"));
  });

  it.each([
    { initial: false, base: "/" },
    { initial: true, base: "/" },
    { initial: true, base: "/OpenSesame" },
  ])(
    "ignores unrelated hash POP before target ($base initial=$initial)",
    async ({ initial, base }) => {
      const search = initial ? "?f=all" : "?f=a b";
      const vault = mount([initial ? `/vault${search}` : "/vault"], base);
      if (!initial) await run(() => vault.go(`/vault${search}`));
      await run(() => vault.go(`/vault/a${search}`));
      const release = retainNativePop();
      queueSettings(vault, undefined, `/vault${search}`);
      try {
        window.location.hash = "unrelated";
        const path = `/vault/a${search}#unrelated`;
        const url = new URL(path, window.location.href);
        const expected = url.pathname + url.search + url.hash;
        await waitFor(() => expect(vault.at()).toBe(expected));
      } finally {
        release();
        await waitFor(() => expect(vault.at()).toBe("/settings"));
      }
    },
  );

  it("does not retain the old owner's command while a replacement jumps before POP", async () => {
    const vault = await openItem();
    const release = retainNativePop();
    queueSettings(vault, vault.remount);
    await run(() => vault.ascend("tree", "/vault"));
    expect(vault.at()).toBe("/vault/a?f=all");
    await run(() => jump(vault, "vault"));
    expect(vault.at()).toBe("/vault/a?f=all");
    release();
    await waitFor(() => expect(vault.at()).toBe("/vault"));
    expect(vault.at()).not.toBe("/settings");
  });

  it("clears an unowned traversal when native POP arrives before a new workspace", async () => {
    const vault = await openItem();
    const release = retainNativePop();
    queueSettings(vault, vault.close);
    release();
    const route = () => window.location.pathname + window.location.search;
    await waitFor(() => expect(route()).toBe("/vault?f=all"));
    const replacement = mount(["/vault"], "/");
    await run(() => jump(replacement, "settings"));
    expect(replacement.at()).toBe("/settings");
  });

  it("releases the barrier when the native traversal request throws", async () => {
    const vault = await openItem();
    vi.spyOn(window.history, "go").mockImplementation(() => {
      throw new Error("native traversal refused");
    });
    expect(() => act(() => vault.ascend("list", "/vault?f=all"))).toThrow(
      "native traversal refused",
    );
    await run(() => jump(vault, "settings"));
    expect(vault.at()).toBe("/settings");
  });

  it("climbing to the tree pops the list, so the system Back goes past it", async () => {
    const vault = mount(["/", "/vault"]);
    await run(() => vault.go("/vault?f=all"));
    await run(() => vault.ascend("tree", "/vault"));
    expect(vault.at()).toBe("/vault");
    expect(vault.type()).toBe("POP");
    await run(() => vault.back());
    expect(vault.at()).toBe("/");
  });

  it("pops past the filter switches between the list and the tree", async () => {
    const vault = mount(["/", "/vault"]);
    await run(() => vault.go("/vault?f=all"));
    await run(() => vault.go("/vault?f=login"));
    await run(() => vault.go("/vault?f=secret"));
    await run(() => vault.ascend("tree", "/vault"));
    expect(vault.at()).toBe("/vault");
    await run(() => vault.back());
    expect(vault.at()).toBe("/");
  });

  it("climbs from an item to the list it came from, not the one before", async () => {
    const vault = await openItem(mount(["/vault"]));
    await run(() => vault.ascend("list", "/vault?f=all"));
    expect(vault.at()).toBe("/vault?f=all");
    await run(() => vault.ascend("tree", "/vault"));
    expect(vault.at()).toBe("/vault");
  });

  it("replaces the entry when no earlier entry holds the pane", async () => {
    const vault = mount(["/vault?f=all"]);
    await run(() => vault.ascend("tree", "/vault"));
    expect(vault.at()).toBe("/vault");
    expect(vault.type()).toBe("REPLACE");
  });

  it("learns an entry it returns to by the system Back button", async () => {
    const vault = await openItem(mount(["/vault"]));
    await run(() => vault.back());
    expect(vault.at()).toBe("/vault?f=all");
    await run(() => vault.ascend("tree", "/vault"));
    expect(vault.at()).toBe("/vault");
    expect(vault.type()).toBe("POP");
  });

  it("does nothing from a pane that is not below the target", async () => {
    const vault = await openItem(mount(["/vault"]));
    await run(() => vault.go("/vault"));
    await run(() => vault.ascend("list", "/vault?f=all"));
    expect(vault.at()).toBe("/vault");
    await run(() => vault.ascend("tree", "/vault"));
    expect(vault.at()).toBe("/vault");
    expect(vault.type()).toBe("PUSH");
  });

  it("takes no pop from a screen the router has already left", async () => {
    const vault = await openItem(mount(["/vault"]));
    window.history.replaceState({ key: "ahead", idx: 9 }, "");
    try {
      await run(() => vault.ascend("list", "/vault?f=all"));
      expect(vault.at()).toBe("/vault/a?f=all");
    } finally {
      window.history.replaceState(null, "");
    }
    await run(() => vault.ascend("list", "/vault?f=all"));
    expect(vault.at()).toBe("/vault?f=all");
  });
});

describe("UpLink", () => {
  // Suppress jsdom navigation after React handles the click.
  const stopNavigation = (event: Event) => event.preventDefault();
  afterEach(() => document.removeEventListener("click", stopNavigation));
  function renderLink(ascend: Ascend | null) {
    document.addEventListener("click", stopNavigation);
    const view = render(
      <MemoryRouter initialEntries={["/vault?f=all"]}>
        <AscendProvider value={ascend}>
          <UpLink pane="tree" to="/vault">
            up
          </UpLink>
        </AscendProvider>
      </MemoryRouter>,
    );
    return view.getByRole("link", { name: "up" });
  }
  it("climbs through the trail where the panes are drilled into", () => {
    const ascend = vi.fn();
    fireEvent.click(renderLink(ascend));
    expect(ascend).toHaveBeenCalledWith("tree", "/vault");
  });

  it("keeps its address, so it can still open in a new tab", () => {
    expect(renderLink(vi.fn()).getAttribute("href")).toBe("/vault");
  });

  it("leaves a modified click to the browser", () => {
    const ascend = vi.fn();
    fireEvent.click(renderLink(ascend), { ctrlKey: true });
    expect(ascend).not.toHaveBeenCalled();
  });

  it("is an ordinary link where there is no trail", () => {
    const link = renderLink(null);
    const event = new MouseEvent("click", { bubbles: true, cancelable: true });
    link.dispatchEvent(event);
    expect(link.getAttribute("href")).toBe("/vault");
  });
});
