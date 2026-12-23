/** @vitest-environment jsdom */

/**
 * The production renderer keeps the page a person moved to in the document,
 * when the page they moved from was still loading (`preact-react-compat.mjs`).
 */

import assert from "node:assert/strict";
import { createElement as h, options, render } from "preact";
import { Suspense } from "preact/compat";
import { useContext, useState } from "preact/hooks";
import { test } from "vitest";
import { createContext } from "./preact-react-compat.mjs";

const turn = () => new Promise((resolve) => setTimeout(resolve, 0));

const Path = createContext("a");
const downloads = new Map();
const set = { path: () => {}, shell: () => {} };

/** Suspends until its own download is finished. */
function Page({ name }) {
  let entry = downloads.get(name);
  if (!entry) {
    entry = { done: false };
    entry.promise = new Promise((resolve) => {
      entry.finish = () => {
        entry.done = true;
        resolve();
      };
    });
    downloads.set(name, entry);
  }
  if (!entry.done) throw entry.promise;
  return h("p", null, name);
}
const PageA = () => h(Page, { name: "a" });
const PageB = () => h(Page, { name: "b" });
const PageC = () => h(Page, { name: "c" });
const TABLE = { a: PageA, b: PageB, c: PageC };

function Routes() {
  const path = useContext(Path);
  return h("main", { key: path }, h(TABLE[path]));
}

function Shell() {
  const [count, setCount] = useState(0);
  set.shell = () => setCount((value) => value + 1);
  return h(
    "section",
    { "data-count": count },
    h(Suspense, { fallback: h("i", null, "loading") }, h(Routes)),
  );
}

function Router() {
  const [path, setPath] = useState("a");
  set.path = setPath;
  return h(Path.Provider, { value: path }, h(Shell));
}

const finish = (name) => downloads.get(name)?.finish();

test("a page replaced while it was loading leaves the next page in the document", async () => {
  const root = document.createElement("div");
  document.body.append(root);
  render(h(Router), root);
  finish("a");
  await turn();
  await turn();
  assert.equal(root.querySelector("main")?.textContent, "a");

  for (const [left, next] of [
    ["b", "a"],
    ["b", "c"],
    ["b", "a"],
  ]) {
    set.path(left);
    await turn();
    set.path(next);
    await turn();
    set.shell();
    await turn();
    finish(next);
    await turn();
    await turn();
    assert.equal(
      root.querySelector("main")?.textContent,
      next,
      `${next} after ${left}: ${root.innerHTML}`,
    );
    assert.equal(root.querySelector("i"), null);
  }
  render(null, root);
  root.remove();
});

test("a boundary is told of a replaced page after the render, once", async () => {
  let told = 0;
  const vnode = { __c: { __R: () => (told += 1) } };
  options.unmount(vnode);
  assert.equal(told, 0);
  await turn();
  assert.equal(told, 1);
  options.unmount(vnode);
  await turn();
  assert.equal(told, 1);
});
