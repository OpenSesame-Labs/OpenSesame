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
      provider = () => {
        if (
          globalThis.navigator?.storage !== current ||
          current.getDirectory !== get
        )
          throw new Error("Original browser storage provider changed.");
        return fixed();
      };
    }
    return provider;
  };
}
