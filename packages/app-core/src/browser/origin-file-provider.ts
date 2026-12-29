import { storageWritesHalted } from "../lib/storage-halt.js";
import { indexedRoot } from "./indexed-origin-files.js";

/** One stable provider per StorageManager, method and database factory. */
const bindOriginal = Function.prototype.call.bind(Function.prototype.bind);
export function createBrowserOriginFileProvider() {
  let manager: StorageManager | undefined;
  let method: StorageManager["getDirectory"] | undefined;
  let factory: IDBFactory | undefined;
  let provider: (() => Promise<FileSystemDirectoryHandle>) | undefined;
  return () => {
    const current = globalThis.navigator?.storage;
    const get = current?.getDirectory;
    const database = globalThis.indexedDB;
    if (!get && (!database || !globalThis.navigator?.locks?.request))
      return undefined;
    if (
      !provider ||
      current !== manager ||
      get !== method ||
      database !== factory
    ) {
      manager = current;
      method = get;
      factory = database;
      const fixed: typeof get = get && bindOriginal(get, current);
      let selected: ReturnType<typeof indexedRoot> | undefined;
      provider = async () => {
        if (
          globalThis.navigator?.storage !== current ||
          current?.getDirectory !== get ||
          globalThis.indexedDB !== database
        )
          throw new Error("Original browser storage provider changed.");
        if (storageWritesHalted() && fixed) return fixed();
        if (database) {
          selected ??= indexedRoot(!!fixed);
          const root = await selected;
          if (root) return root;
        }
        if (!fixed) throw new Error("Local files unavailable");
        return fixed();
      };
    }
    return provider;
  };
}
