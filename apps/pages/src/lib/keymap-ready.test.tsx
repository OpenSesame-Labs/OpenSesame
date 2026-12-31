/** @vitest-environment jsdom */
import { cleanup, render } from "@testing-library/react";
import { type ReactNode, useLayoutEffect, useRef } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it } from "vitest";
import { RecordWorkspace } from "../components/RecordWorkspace.js";
import { useListingSearch } from "../components/SlashSearch.js";
import { useRailKeyboard } from "../components/useRailKeyboard.js";
import {
  makeAccount,
  vaultTreeActions,
} from "../sections/vault/section-items.test-support.js";
import { VaultTree } from "../sections/vault/VaultTree.js";
import {
  currentRailTarget,
  currentSearchTarget,
  currentVaultTarget,
} from "./keymap-targets.js";
import { stubMatchMedia } from "./use-narrow.test-support.js";

/**
 * Preact runs `useEffect` a frame after it draws. A listing that registered
 * there was on screen, and could hold focus, while its keys did nothing: F6
 * from the rail stayed on the rail. A layout effect of an ancestor runs after
 * every layout effect below it and before any `useEffect`, so what it reads is
 * what the first key press after the paint would find.
 */
function AtPaint({
  read,
  children,
}: {
  read: () => void;
  children: ReactNode;
}) {
  useLayoutEffect(read, [read]);
  return <MemoryRouter initialEntries={["/vault"]}>{children}</MemoryRouter>;
}

function targetAtPaint<T>(read: () => T | null, listing: ReactNode): T | null {
  let found: T | null = null;
  render(
    <AtPaint
      read={() => {
        found = read();
      }}
    >
      {listing}
    </AtPaint>,
  );
  return found;
}

function Rail() {
  const tree = useRef<HTMLDivElement>(null);
  const navigate = useRef(() => undefined);
  const here = useRef("/vault");
  useRailKeyboard(tree, navigate, here);
  return <div ref={tree} role="tree" tabIndex={0} />;
}

function Searchable() {
  useListingSearch();
  return null;
}

beforeEach(() => stubMatchMedia(() => false));
afterEach(cleanup);

it("answers keys on the vault list as soon as it is drawn", () => {
  const item = makeAccount({ id: "itm_1", name: "Webmail" });
  expect(
    targetAtPaint(
      currentVaultTarget,
      <VaultTree
        items={[item]}
        folders={[]}
        title="All items"
        total={1}
        actions={vaultTreeActions()}
        emptyMessage="Nothing here"
      />,
    ),
  ).not.toBeNull();
});

it("answers keys on a record list as soon as it is drawn", () => {
  expect(
    targetAtPaint(
      currentVaultTarget,
      <RecordWorkspace
        section="Identity"
        title="Agents"
        rootPath="/identity"
        listPath="/identity?view=agents"
        selectedId={null}
        detailOpen={false}
        rows={[{ id: "alpha", label: "Alpha", to: "/identity#alpha" }]}
      >
        <h1>Agents</h1>
      </RecordWorkspace>,
    ),
  ).not.toBeNull();
});

it("answers the search key as soon as a list is drawn", () => {
  expect(targetAtPaint(currentSearchTarget, <Searchable />)).not.toBeNull();
});

it("answers keys on the sidebar as soon as it is drawn", () => {
  expect(targetAtPaint(currentRailTarget, <Rail />)).not.toBeNull();
});
