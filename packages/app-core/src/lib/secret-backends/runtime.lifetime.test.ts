import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { deviceConnection } from "../device-connectors.js";
import { vaultStore } from "../vault/store.js";
import {
  connectSecretBackend,
  probeSecretBackend,
  saveSecretBackendConnection,
  secretBackendRuntimeSeams,
} from "./runtime.js";
import {
  deferred,
  remoteDraft,
  runtimeFixture,
} from "./runtime.test-support.js";

let fixture: Awaited<ReturnType<typeof runtimeFixture>>;
beforeEach(async () => {
  fixture = await runtimeFixture();
});
afterEach(async () => {
  await fixture.close();
});
function holdNextResponse() {
  const entered = deferred<void>();
  const resume = deferred<void>();
  fixture.fetcher.mockImplementationOnce(async () => {
    entered.resolve();
    await resume.promise;
    return Response.json({ id: "vault" });
  });
  return { entered: entered.promise, resume: () => resume.resolve() };
}

it("a saved edit invalidates the admitted handle and an older authentication cannot reactivate it", async () => {
  const { connectionId } = await saveSecretBackendConnection(remoteDraft());
  const first = await connectSecretBackend(connectionId);
  await expect(
    first.backend.listItems({ ...first.session }),
  ).rejects.toMatchObject({ code: "authentication" });
  const { entered, resume } = holdNextResponse();
  const pending = connectSecretBackend(connectionId);
  const stale = expect(pending).rejects.toMatchObject({ code: "stale" });
  await entered;
  await saveSecretBackendConnection(
    { ...remoteDraft(), name: "Changed while signing in" },
    connectionId,
  );
  resume();
  await stale;
  await expect(first.backend.listItems(first.session)).rejects.toMatchObject({
    code: "stale",
  });
  expect(deviceConnection(connectionId)?.status).toBe("pending");
});
it("vault lock revokes a live opaque session and refuses all further provider I/O", async () => {
  const original = secretBackendRuntimeSeams.createBackend;
  const disconnect = vi.fn();
  vi.spyOn(secretBackendRuntimeSeams, "createBackend").mockImplementation(
    async (mode, check) => {
      const backend = await original(mode, check);
      const close = backend.disconnect.bind(backend);
      vi.spyOn(backend, "disconnect").mockImplementation(async (session) => {
        disconnect();
        await close(session);
      });
      return backend;
    },
  );
  const { connectionId } = await saveSecretBackendConnection(remoteDraft());
  const open = await connectSecretBackend(connectionId);
  expect(deviceConnection(connectionId)?.status).toBe("active");
  vaultStore.lock();
  await Promise.resolve();
  fixture.fetcher.mockClear();
  await expect(open.backend.listItems(open.session)).rejects.toMatchObject({
    code: "stale",
  });
  expect(fixture.fetcher).not.toHaveBeenCalled();
  expect(disconnect).toHaveBeenCalledOnce();
  expect(deviceConnection(connectionId)?.status).toBe("pending");
  await expect(connectSecretBackend(connectionId)).rejects.toMatchObject({
    code: "locked",
  });
});
it("a probe whose target changes while awaiting HTTP fails without promoting a connection", async () => {
  const { connectionId } = await saveSecretBackendConnection(remoteDraft());
  const { entered, resume } = holdNextResponse();
  const pending = probeSecretBackend(remoteDraft(), connectionId);
  const failure = expect(pending).rejects.toMatchObject({ code: "stale" });
  await entered;
  await saveSecretBackendConnection(
    { ...remoteDraft(), name: "Changed" },
    connectionId,
  );
  resume();
  await failure;
  expect(deviceConnection(connectionId)?.status).toBe("pending");
});
it("session delivery after a lock is rejected and no second request is issued", async () => {
  const { connectionId } = await saveSecretBackendConnection(remoteDraft());
  const { entered, resume } = holdNextResponse();
  const pending = connectSecretBackend(connectionId);
  const failure = expect(pending).rejects.toMatchObject({ code: "stale" });
  await entered;
  vaultStore.lock();
  resume();
  await failure;
  expect(fixture.fetcher).toHaveBeenCalledTimes(1);
});
it("an older authentication cannot close or replace the later successfully admitted connection", async () => {
  const { connectionId } = await saveSecretBackendConnection(remoteDraft());
  const { entered, resume } = holdNextResponse();
  const older = connectSecretBackend(connectionId);
  const failure = expect(older).rejects.toMatchObject({ code: "stale" });
  await entered;
  const newer = await connectSecretBackend(connectionId);
  resume();
  await failure;
  expect(await newer.backend.listItems(newer.session)).toEqual([]);
  expect(deviceConnection(connectionId)?.status).toBe("active");
});
it("saving a live connection closes its SDK session without marking the new configuration authenticated", async () => {
  const { connectionId } = await saveSecretBackendConnection(remoteDraft());
  const open = await connectSecretBackend(connectionId);
  await saveSecretBackendConnection(
    { ...remoteDraft(), name: "Edited live target" },
    connectionId,
  );
  fixture.fetcher.mockClear();
  await expect(open.backend.listItems(open.session)).rejects.toMatchObject({
    code: "stale",
  });
  expect(fixture.fetcher).not.toHaveBeenCalled();
  expect(deviceConnection(connectionId)?.status).toBe("pending");
});
