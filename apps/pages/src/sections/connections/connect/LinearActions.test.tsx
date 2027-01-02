import { kvForgetAll } from "@opensesame/app-core/lib/kv.js";
import { readLinearConnector } from "@opensesame/app-core/lib/linear-connectors.js";
import { linearApiSeams } from "@opensesame/app-core/lib/linear-http.js";
/** @vitest-environment jsdom */
import { clearNotices, listNotices } from "@opensesame/app-core/lib/notices.js";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type CopyResult, vaultHooksSeams } from "../../../lib/vault/hooks.js";
import { LinearActions } from "./LinearActions.js";
import { LinearWebhookSummary } from "./LinearWebhookSummary.js";
import { LinearFlashHarness } from "./linear-flash.test-support.js";
import {
  createLinearUiConnection,
  installLinearUiWebhook,
  linearUiAccount,
  linearUiResponse,
} from "./linear-ui.test-support.js";

function ActionsScope(props: { onChanged?: () => void }) {
  return (
    <LinearFlashHarness>
      {(onFlash) => (
        <LinearActions connectorId={connectorId} {...props} onFlash={onFlash} />
      )}
    </LinearFlashHarness>
  );
}

const originalCopy = vaultHooksSeams.useCopySecret;
const originalFetch = linearApiSeams.fetch;
let connectorId = "";
const fetcher = vi.fn<typeof linearApiSeams.fetch>();
beforeEach(async () => {
  kvForgetAll();
  clearNotices();
  connectorId = await createLinearUiConnection();
  fetcher.mockReset();
});
afterEach(() => {
  cleanup();
  linearApiSeams.fetch = originalFetch;
  vaultHooksSeams.useCopySecret = originalCopy;
  kvForgetAll();
  clearNotices();
});

const field = (name: string) => screen.getByLabelText(name);
const status = (name: string | RegExp) => screen.getByRole("img", { name });
const button = (name: string) => screen.getByRole("button", { name });

function showActions(onChanged?: () => void) {
  linearApiSeams.fetch = fetcher;
  return render(<ActionsScope onChanged={onChanged} />);
}
async function openCreation() {
  showActions();
  await userEvent.click(
    screen.getByText("Create a Linear issue", { exact: true }),
  );
}

function issueReply(title: string, url: string) {
  const issue = { id: "issue-1", identifier: "OS-1", title, url };
  fetcher.mockResolvedValue(linearUiResponse({ issues: { nodes: [issue] } }));
}

it("awaits provider results, uses the selected actor, and renders returned issue links", async () => {
  issueReply("A real result", "https://linear.app/example/issue/OS-1");
  showActions();
  await userEvent.selectOptions(field("Act as"), "user");
  await userEvent.click(button("Read Linear issues"));
  await waitFor(() =>
    expect(
      screen.getByRole("link", { name: "OS-1 · A real result" }),
    ).toHaveProperty("href", "https://linear.app/example/issue/OS-1"),
  );
  const [url, init] = fetcher.mock.calls[0] ?? [];
  expect(url).toBe("https://api.linear.app/graphql");
  expect(new Headers(init?.headers).get("authorization")).toBe(
    "Bearer private-user-token",
  );
  expect(String(init?.body)).toContain("OpenSesameIssues");
});

it("refreshes the connection summary after Linear invalidates an actor", async () => {
  fetcher.mockResolvedValue(new Response("", { status: 401 }));
  const onChanged = vi.fn();
  showActions(onChanged);
  await userEvent.click(button("Read Linear issues"));
  await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
  const name = "Linear authorization expired or was refused. Reconnect Linear.";
  await waitFor(() =>
    expect(listNotices().filter((notice) => notice.body === name)).toHaveLength(
      1,
    ),
  );
  expect(listNotices()).toHaveLength(1);
  expect(status(name)).toBeTruthy();
  expect(readLinearConnector(connectorId)?.app?.needsReauth).toBe(true);
});

it("retains issue details after a provider refusal and clears them only after creation succeeds", async () => {
  fetcher.mockResolvedValueOnce(linearUiResponse(linearUiAccount));
  fetcher.mockResolvedValueOnce(new Response("", { status: 403 }));
  await openCreation();
  const create = button("Create issue in Linear");
  expect(create).toHaveProperty("disabled", true);
  await userEvent.click(button("Load Linear teams"));
  await waitFor(() =>
    expect(field("Linear team")).toHaveProperty("value", "team-1"),
  );
  const title = "Investigate connection";
  const description = "Keep this draft after errors.";
  await userEvent.type(field("Issue title"), title);
  await userEvent.type(field("Issue description"), description);
  await userEvent.click(create);
  await waitFor(() =>
    expect(listNotices()[0]?.body).toContain("Linear refused this operation"),
  );
  expect(screen.queryByRole("alert")).toBeNull();
  expect(status(/Linear refused this operation/)).toBeTruthy();
  expect(field("Issue title")).toHaveProperty("value", title);
  expect(
    screen.queryByText("Issue created in Linear", { exact: true }),
  ).toBeNull();
  fetcher.mockResolvedValueOnce(
    linearUiResponse({
      issueCreate: {
        success: true,
        issue: {
          id: "issue-2",
          identifier: "ENG-2",
          title,
          description,
          url: "https://linear.app/example/issue/ENG-2",
        },
      },
    }),
  );
  await userEvent.click(create);
  await waitFor(() =>
    expect(
      screen.getByRole("link", { name: "ENG-2 · Investigate connection" }),
    ).toBeTruthy(),
  );
  const created = fetcher.mock.calls.at(-1)?.[1];
  expect(JSON.parse(String(created?.body))).toMatchObject({
    variables: { input: { teamId: "team-1", title, description } },
  });
  expect(new Headers(created?.headers).get("authorization")).toBe(
    "private-api-key",
  );
  for (const label of ["Issue title", "Issue description"])
    expect(field(label)).toHaveProperty("value", "");
  expect(listNotices()).toEqual([]);
});

it("does not reuse one actor's team selection or results after changing actors", async () => {
  fetcher.mockResolvedValue(linearUiResponse(linearUiAccount));
  await openCreation();
  await userEvent.click(button("Load Linear teams"));
  await waitFor(() => expect(field("Linear team")).toBeTruthy());
  await userEvent.selectOptions(field("Act as"), "user");
  expect(status("Linear write or issues:create scope required")).toBeTruthy();
  expect(screen.queryByLabelText("Linear team")).toBeNull();
  expect(button("Create issue in Linear")).toHaveProperty("disabled", true);
});

it("keeps operation names accessible on icon keys and the create commit beside its fields", async () => {
  await openCreation();
  for (const name of [
    "Read Linear issues",
    "Read Linear projects",
    "Load Linear teams",
    "Create issue in Linear",
  ]) {
    const key = button(name);
    expect(key.textContent?.trim()).toBe("");
    expect(key.getAttribute("title")).toBe(name);
    expect(key.querySelector("svg")).toBeTruthy();
  }
  const create = button("Create issue in Linear");
  expect(create.className).toBe("go");
  expect(create.parentElement?.querySelector(".go-verb")?.textContent).toBe(
    "Create issue in Linear",
  );
});

it("rejects untrusted provider URLs and offers no operations without a verified actor", async () => {
  issueReply("Unsafe destination", "https://linear.app.attacker.example/issue");
  const view = showActions();
  await userEvent.click(button("Read Linear issues"));
  await waitFor(() =>
    expect(listNotices()[0]?.body).toContain("Linear did not complete"),
  );
  expect(screen.queryByRole("link")).toBeNull();
  kvForgetAll();
  view.rerender(<ActionsScope />);
  expect(
    screen.queryByRole("button", { name: "Read Linear issues" }),
  ).toBeNull();
});

const secret = "private-signing-secret";
const copyButton = () => button("Copy webhook signing secret");

async function showWebhook(failure?: Error) {
  await installLinearUiWebhook(connectorId);
  const copy = vi
    .fn<(value: string) => Promise<CopyResult>>()
    .mockResolvedValue("copied");
  vaultHooksSeams.useCopySecret = () => copy;
  if (failure) copy.mockRejectedValue(failure);
  const onFlash = vi.fn();
  const { container } = render(
    <LinearFlashHarness>
      {(report) => (
        <LinearWebhookSummary
          connectorId={connectorId}
          onFlash={(flash) => {
            report(flash);
            onFlash(flash);
          }}
        />
      )}
    </LinearFlashHarness>,
  );
  return { container, onFlash, copy };
}

it("copies the sealed signing secret only on a user's click and never renders it", async () => {
  const { container, copy } = await showWebhook();
  expect(copy).not.toHaveBeenCalled();
  const control = copyButton();
  expect(control.textContent?.trim()).toBe("");
  expect(control.getAttribute("title")).toContain("Linear-Signature");
  expect(container.innerHTML).not.toContain(secret);
  await userEvent.click(copyButton());
  await waitFor(() => expect(status("Signing secret copied")).toBeTruthy());
  expect(copy).toHaveBeenCalledWith(secret);
  expect(container.innerHTML).not.toContain(secret);
});

it("reports denied clipboard access without claiming a successful copy or revealing the secret", async () => {
  const { container, onFlash } = await showWebhook(new Error(secret));
  await userEvent.click(copyButton());
  const text =
    "Could not copy the signing secret. Check clipboard access and try again.";
  await waitFor(() =>
    expect(onFlash).toHaveBeenCalledWith({ tone: "err", text }),
  );
  expect(container.innerHTML).not.toContain(secret);
  expect(screen.queryByText(/Signing secret copied/)).toBeNull();
  expect(status(/Could not copy the signing secret/)).toBeTruthy();
  expect(listNotices().map((notice) => notice.body)).toEqual([text]);
  expect(JSON.stringify(listNotices())).not.toContain(secret);
});
