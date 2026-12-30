import { isFunction } from "@opensesame/os-domain";
import { usesIndexedFiles } from "../lib/at-rest/idb-key-store.js";
import { atRestSettled } from "../lib/at-rest/key.js";
import { indexedRoot } from "./indexed-origin-files.js";

/** A stable original native provider for one unchanged StorageManager method. */
const bindOriginal = Function.prototype.call.bind(Function.prototype.bind);
export function createBrowserOriginFileProvider() {
  let manager: StorageManager | undefined;
  let method: StorageManager["getDirectory"] | undefined;
  let provider: (() => Promise<FileSystemDirectoryHandle>) | undefined;
  let indexed: ReturnType<typeof indexedRoot> | undefined;
  const fallback = () => (indexed ??= indexedRoot());
  return () => {
    const device = atRestSettled();
    if (device?.durable && usesIndexedFiles(device.key))
      return isFunction(globalThis.navigator?.locks?.request)
        ? fallback
        : undefined;
    const current = globalThis.navigator?.storage;
    const get = current?.getDirectory;
    if (!current || !get) return undefined;
    if (current !== manager || get !== method) {
      manager = current;
      method = get;
      const fixed: typeof get = bindOriginal(get, current);
      let pending: Promise<FileSystemDirectoryHandle> | undefined;
      provider = () => {
        if (
          globalThis.navigator?.storage !== current ||
          current.getDirectory !== get
        )
          throw new Error("Original browser storage provider changed.");
        // A boot batch opens many files on the same root. Share the pending
        // browser request only, never a settled handle or a failed attempt.
        pending ??= fixed().finally(() => {
          pending = undefined;
        });
        return pending;
      };
    }
    return provider;
  };
}
