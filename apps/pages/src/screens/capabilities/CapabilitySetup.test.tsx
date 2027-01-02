import { loaderSeams } from "@opensesame/app-core/lib/capabilities/loader.js";
import {
  FIXTURE_CATALOG,
  FIXTURE_MANAGED_POLICY,
} from "@opensesame/app-core/lib/configuration/doubles/composition-fixture.js";
import {
  double,
  installDoublePorts,
  resetDouble,
} from "@opensesame/app-core/lib/configuration/doubles/test-support.js";
/** @vitest-environment jsdom */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { expectInTray, inTray } from "../../components/tray.test-support.js";
import {
  CapabilitySetup,
  capabilitySetupViewSeams,
} from "./CapabilitySetup.js";
import { downloadSeams } from "./download.js";
import {
  type CapabilitySetupModel,
  useCapabilitySetup,
} from "./useCapabilitySetup.js";

// The real hook, with its latest model kept: the outcome stage draws no
// control that goes back, so the test drives `cancel` as the UI would.
let latestModel: CapabilitySetupModel | null = null;
const originalViewSeams = { ...capabilitySetupViewSeams };
Object.assign(capabilitySetupViewSeams, {
  useModel: (join: boolean) => {
    const model = useCapabilitySetup(join);
    latestModel = model;
    return model;
  },
});
afterAll(() => Object.assign(capabilitySetupViewSeams, originalViewSeams));

installDoublePorts();

const fetchSpy = vi.fn();

beforeEach(() => {
  resetDouble();
  fetchSpy.mockReset();
  vi.stubGlobal("fetch", fetchSpy);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const approved = () => double.getSnapshot().plan?.approvedCapabilities;
const card = (id: string) => screen.getByTestId(`capability-card-${id}`);
const connectorCard = () => card("connectors.external");
const reviewPanel = () => screen.getByTestId("capability-review");
const outcome = () => screen.getByTestId("capability-outcome");
const applyButton = () => screen.getByTestId("capability-apply");
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const publish = "Publish deployment configuration";

function clickButton(name: string | RegExp) {
  fireEvent.click(button(name));
}
function choose(preset?: "custom" | "homelab" | "personal") {
  render(<CapabilitySetup />);
  clickButton(/^Choose features/);
  if (preset) fireEvent.click(screen.getByTestId(`purpose-card-${preset}`));
}
function reviewHomelab() {
  choose("homelab");
  clickButton("Save on this device");
}
function refuseCommit() {
  vi.spyOn(double, "commit").mockResolvedValueOnce(
    // SAFETY: fixture matches the refused commit contract, which the setup hook reads only as `status` and `reason`.
    { status: "refused", reason: "policy withdrew it" } as never,
  );
  reviewHomelab();
  fireEvent.click(applyButton());
  return "Couldn’t save these features. Review your choices and try again.";
}
async function applyDraft() {
  fireEvent.click(applyButton());
  await waitFor(() => expect(outcome()).toBeTruthy());
}
function pick(id: string) {
  const toggle = card(id).querySelector(".capcard__pick");
  if (!(toggle instanceof HTMLButtonElement))
    throw new Error(`no pick on ${id}`);
  return toggle;
}

describe("CONSENT-01 — the cards import nothing and connect to nothing", () => {
  it("renders every card, opens every detail sheet and toggles roots without a single import or request", () => {
    // The loader's only road to an optional module is the module table.
    const moduleTable = vi.spyOn(loaderSeams, "moduleTable");
    choose("custom");
    for (const { id, tier, title } of FIXTURE_CATALOG.capabilities) {
      // Always-on capabilities are in every plan: no card to choose them.
      if (tier === "core") {
        expect(screen.queryByTestId(`capability-card-${id}`)).toBeNull();
        continue;
      }
      expect(card(id)).toBeTruthy();
      clickButton(`Details of ${title}`);
      expect(card(id).textContent).toContain("included in this version");
      fireEvent.click(pick(id));
    }
    expect(moduleTable).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(double.commits).toHaveLength(0);
  });

  it("states every fact from the descriptor, including egress and permissions", () => {
    choose("custom");
    clickButton("Details of Push notifications");
    const text = card("notifications.web-push").textContent ?? "";
    expect(text).toContain("notifications");
    expect(text).toContain("external-service → the push service (on its own)");
    expect(text).toContain("service-worker");
    expect(text).toContain("Push notifications");
  });
});

describe("purpose cards are presets, previewed until Apply", () => {
  it("renders one card per preset and pre-ticks the preset's defaults as a draft", () => {
    choose();
    const presets = ["personal", "family", "homelab", "organization", "custom"];
    for (const id of presets) {
      expect(screen.getByTestId(`purpose-card-${id}`)).toBeTruthy();
    }
    fireEvent.click(screen.getByTestId("purpose-card-homelab"));
    for (const id of ["connectors.external", "backup.git-remote"]) {
      expect(pick(id).getAttribute("aria-pressed")).toBe("true");
    }
    expect(connectorCard().textContent).toContain("not yet applied");
    expect(double.commits).toHaveLength(0);
    expect(approved()).not.toContain("connectors.external");
  });
});

describe("CONSENT-02 — cancel leaves the store untouched", () => {
  it("discards a reviewed draft with zero commits, disables or invalidations", () => {
    reviewHomelab();
    expect(reviewPanel()).toBeTruthy();
    clickButton("Cancel");
    expect(screen.queryByTestId("capability-review")).toBeNull();
    expect(double.commits).toHaveLength(0);
    expect(double.disabled).toHaveLength(0);
    expect(double.invalidations).toHaveLength(0);
    expect(double.getSnapshot().generation).toBe(1);
  });
});

describe("CONSENT-03 — apply commits exactly the reviewed roots", () => {
  it("commits the draft's roots with a receipt bound to the reviewed plan, then reports the outcome", async () => {
    choose("homelab");
    fireEvent.click(pick("agents.webmcp"));
    clickButton("Save on this device");
    const review = reviewPanel();
    expect(review.textContent).toContain("External connectors");
    expect(review.textContent).toContain("the git remote (on its own)");
    // Said first in plain words; the declarations wait under a summary.
    const plain = review.querySelector(".caprev__plain")?.textContent ?? "";
    expect(plain).toContain("Turns on");
    expect(plain).toContain("services on the internet");
    expect(plain).not.toContain("egress");
    expect(review.querySelector("details")?.open).toBe(false);
    expect(applyButton().textContent).toBe("Turn on");
    await applyDraft();
    expect(double.commits).toHaveLength(1);
    const [{ draft, receipt }] = double.commits;
    expect(draft.selectedOptional).toEqual([
      "agents.webmcp",
      "backup.git-remote",
      "connectors.external",
    ]);
    expect(draft.acceptedRequired).toEqual([]);
    expect(receipt.selectionRevision).toBe(draft.revision);
    expect(Object.keys(receipt.exposure)).toContain("backup.git-remote");
    expect(outcome().textContent).toContain("Saved on this device");
    expect(approved()).toContain("agents.webmcp");
  });

  it("reports session-only when the store cannot write durably", async () => {
    resetDouble({ durability: "session-only" });
    render(<CapabilitySetup />);
    clickButton(/^Use only the basics/);
    fireEvent.click(applyButton());
    await waitFor(() =>
      expect(outcome().textContent).toContain("this session only"),
    );
    // A result to read, not a failure: nothing goes to the tray.
    expect(inTray("this session only")).toBe(false);
    expect(double.commits[0]?.draft.selectedOptional).toEqual([]);
  });

  it("trays a refused commit under an err mark and prints no sentence", async () => {
    const label = refuseCommit();
    await screen.findByRole("img", { name: label });
    await expectInTray(label);
    expect(outcome().textContent).not.toContain("policy withdrew it");
  });

  it("takes a refused commit's notice out of the tray when the outcome clears", async () => {
    const label = refuseCommit();
    await expectInTray(label);
    // The outcome stage has no control that goes back; the hook's own
    // `cancel` (setOutcome(null)) is what going back calls.
    act(() => latestModel?.cancel());
    await waitFor(() => expect(inTray(label)).toBe(false));
    expect(screen.queryByTestId("capability-outcome")).toBeNull();
  });
});

describe("dependency conflicts explain before/after and offer the alternative", () => {
  it("shows the prohibited dependency and the core alternative, never changing the prohibition", () => {
    resetDouble({
      policy: FIXTURE_MANAGED_POLICY,
      provenance: "same-origin-deployment",
      selection: {
        schemaVersion: 1,
        kind: "InstallationCapabilitySelection",
        instanceId: "acme",
        installationId: "inst-1",
        basePolicyRevision: "7",
        revision: "1",
        acceptedRequired: ["sharing.household"],
        selectedOptional: [],
        chosenAlternatives: { transport: "sharing.drops" },
        delivery: { prefetch: "none", offlineCache: "shell-only" },
      },
    });
    choose();
    expect(screen.queryByTestId("purpose-card-custom")).toBeNull();
    expect(connectorCard().textContent).toContain(
      "blocked by your administrator",
    );
    fireEvent.click(pick("backup.git-remote"));
    clickButton("Save on this device");
    const review = reviewPanel();
    expect(review.textContent).toContain("which this instance prohibits");
    expect(button(/Encrypted file backup/)).toBeTruthy();
    expect(applyButton().hasAttribute("disabled")).toBe(true);
    expect(double.getSnapshot().policy?.capabilities.prohibited).toContain(
      "connectors.external",
    );
    clickButton(/Encrypted file backup/);
    expect(reviewPanel().textContent).not.toContain("prohibits");
    expect(double.commits).toHaveLength(0);
  });
});

describe("CONSENT-10 — export is a file, publish is absent without its capability", () => {
  it("exports the instance configuration and reads it back equal; offers no publish control", async () => {
    const save = vi
      .spyOn(downloadSeams, "save")
      .mockResolvedValue("downloaded");
    choose("personal");
    expect(screen.queryByRole("button", { name: publish })).toBeNull();
    clickButton("Export instance configuration");
    expect(save).toHaveBeenCalledOnce();
    const { reimportMatches } = await import(
      "@opensesame/app-core/lib/configuration/capabilities-export.js"
    );
    expect(
      reimportMatches(save.mock.calls[0]?.[1] ?? "", double.getSnapshot()),
    ).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("offers publish only once a publication capability is approved", async () => {
    reviewHomelab();
    await applyDraft();
    expect(button(publish)).toBeTruthy();
  });
});
