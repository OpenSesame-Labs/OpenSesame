/**
 * React 19's optimistic hook is imported by React Router 8 even when an app
 * uses only its declarative BrowserRouter. Preact does not export the hook.
 * Its transition implementation is synchronous, so the matching client
 * semantics are a reducer-backed optimistic value that resets as soon as the
 * authoritative value changes.
 */
export * from "preact/compat";

import { options } from "preact";
import compat, { useReducer, useRef } from "preact/compat";

/**
 * A page that is replaced while part of it is still loading is unmounted, and
 * Preact 11.3.0 answers that by completing its Suspense boundary on the spot,
 * inside the render that is replacing it. The boundary then puts back the tree
 * it parked while that same tree is being diffed, and the new page is left in
 * the detached container: rendered in full, and never in the document. The
 * boundary is told once the render has finished instead.
 *
 * `__c` and `__R` are the component and its resolve callback under the names
 * every Preact release ships (`mangle.json`). The regression in
 * `preact-compat.integration.test.mjs` fails if either moves.
 */
const unmount = options.unmount;
options.unmount = (vnode) => {
  const component = vnode.__c;
  const resolve = component?.__R;
  if (resolve) {
    component.__R = null;
    queueMicrotask(resolve);
  }
  unmount?.(vnode);
};

export function useOptimistic(authoritative, reducer = (_state, next) => next) {
  const state = useRef({ authoritative, optimistic: authoritative });
  const [, render] = useReducer((value) => value + 1, 0);
  if (!Object.is(state.current.authoritative, authoritative)) {
    state.current = { authoritative, optimistic: authoritative };
  }
  const update = (action) => {
    state.current.optimistic = reducer(state.current.optimistic, action);
    render();
  };
  return [state.current.optimistic, update];
}

export default { ...compat, useOptimistic };
