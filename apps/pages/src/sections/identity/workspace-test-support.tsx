import { IDENTITY_VIEWS } from "@opensesame/app-core/lib/section-view-names.js";
import {
  IDENTITY_ROUTES,
  IDENTITY_TARGETS,
} from "@opensesame/app-core/tutorial/registry/identity-catalog.js";
import { IDENTITY_GOALS } from "@opensesame/app-core/tutorial/registry/identity-goals.js";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, type NavigateFunction, useNavigate } from "react-router";
import { beforeEach } from "vitest";
import { declareTutorialForTest } from "../../modules/tutorial-test-realm.js";
import { IdentitySection } from "../IdentitySection.js";
import { contributeDirectoryPanels } from "./directory-panel-slot.js";
import { DIRECTORY_PANELS } from "./directory-panels.js";
import { contributeIdentityViews } from "./identity-views.js";

/** Exercise a deployment with local IAM, federation and directory provisioning. */
export function installIdentityWorkspace() {
  beforeEach(async ({ onTestFinished }) => {
    const revokeViews = contributeIdentityViews(IDENTITY_VIEWS);
    const revokePanels = contributeDirectoryPanels(DIRECTORY_PANELS);
    onTestFinished(() => {
      revokeViews();
      revokePanels();
    });
    onTestFinished(
      await declareTutorialForTest("identity.federation", {
        targets: IDENTITY_TARGETS,
        goals: IDENTITY_GOALS,
        routes: IDENTITY_ROUTES,
      }),
    );
  });
}

let navigate: NavigateFunction;
function CaptureNavigation() {
  navigate = useNavigate();
  return <IdentitySection />;
}
export function renderIdentity(path = "/identity?view=people") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <CaptureNavigation />
    </MemoryRouter>,
  );
}

export async function openProviderCeremony() {
  await openTab("Providers");
  await userEvent.click(firstButton("Add a sign-in provider"));
}

const views = {
  People: "people",
  Agents: "agents",
  Providers: "providers",
  Devices: "devices",
  Applications: "service-accounts",
  Organizations: "organization",
} as const;
export async function openTab(name: keyof typeof views) {
  await act(async () => {
    await navigate(`/identity?view=${views[name]}`);
  });
  if (name === "Devices")
    await userEvent.click(
      await screen.findByRole("treeitem", { name: "Approve a device" }),
    );
}

/** A device approval answers with a mark; its words are the mark's name. */
export const mark = (name: string | RegExp) =>
  screen.findByRole("img", { name });

export function firstButton(name: string): HTMLElement {
  const matches = screen.getAllByRole("button", { name });
  const found = matches[0];
  if (!found) throw new Error(`no button named ${name}`);
  return found;
}
