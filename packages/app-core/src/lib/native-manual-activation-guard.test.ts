import type { BoundaryValue } from "@opensesame/os-domain";
import { expect, it, vi } from "vitest";
import { readDeviceRows } from "./device-connector-records.js";
import { kvSeams } from "./kv.js";
import {
  installNativeApiTests,
  nativeAnswers,
  nativeApiDraft,
} from "./native-api.test-support.js";
import {
  configureNativeApiConnector,
  verifyNativeApiConnector,
} from "./native-api-connectors.js";
import {
  safeNativeConnectorIcon,
  safeProviderText,
} from "./native-api-verify.js";
import {
  loadNativeConnectorRecord,
  readNativeConnector,
} from "./native-connector-store.js";
import type { NativeProviderTransport } from "./native-connector-transport.js";
import type { NativeConnectorView } from "./native-connector-view.js";
import {
  configureNativeGithubPersonal,
  verifyNativeGithubPersonal,
} from "./native-github-personal.js";
import { nativeUploadedIcon } from "./native-icon.test-support.js";
import {
  configureNativeLocalInstance,
  verifyNativeLocalInstance,
} from "./native-local-instance.js";

/** A provider check may succeed before its initiating capability is disposed during sealing. */

installNativeApiTests();
type Upload = { icon: string; token: string };
function apiInput(provider: string, upload?: Upload) {
  const draft = nativeApiDraft(provider);
  if (!upload) return draft;
  return {
    ...draft,
    icon: upload.icon,
    credentials: { api_key: upload.token },
  };
}
type ManualFlow = {
  provider: string;
  id: string;
  body: BoundaryValue;
  configure: (
    transport: NativeProviderTransport,
    upload?: Upload,
  ) => Promise<NativeConnectorView>;
  verify: (
    id: string,
    transport: NativeProviderTransport,
  ) => Promise<NativeConnectorView>;
};
const flows: ManualFlow[] = [
  {
    id: "github",
    provider: "GitHub",
    body: { id: 12345, login: "octocat", type: "User" },
    configure: (transport, upload) =>
      configureNativeGithubPersonal(apiInput("github", upload), transport),
    verify: verifyNativeGithubPersonal,
  },
  {
    id: "generic-api",
    provider: "generic API",
    body: { data: [] },
    configure: (transport, upload) =>
      configureNativeApiConnector(apiInput("openai", upload), transport),
    verify: verifyNativeApiConnector,
  },
  {
    id: "vault-token",
    provider: "Vault token",
    body: {
      data: {
        entity_id: "user-1",
        display_name: "Engineer",
        policies: ["default"],
        ttl: 3600,
        renewable: true,
      },
    },
    configure: (transport, upload) =>
      configureNativeLocalInstance(
        {
          providerId: "vault",
          displayName: "Vault",
          icon: upload?.icon ?? "",
          endpoint: "https://vault.example.org",
          namespace: "",
          apiKey: upload?.token ?? "hvs.private-manual-token",
        },
        transport,
      ),
    verify: verifyNativeLocalInstance,
  },
];
function stageDisposal(transport: NativeProviderTransport): void {
  let current = true;
  transport.assertCurrent = () => {
    if (!current) throw new Error("Manual provider runtime disposed");
  };
  const write = kvSeams.kvSetDurable;
  vi.mocked(kvSeams.kvSetDurable).mockImplementationOnce(
    async (key, value, beforeCommit) => {
      // Storage encryption/staging awaits; disposal occurs before the physical close.
      await Promise.resolve();
      current = false;
      expect(beforeCommit).toBeTypeOf("function");
      beforeCommit?.();
      await write(key, value, beforeCommit);
    },
  );
}
it.each(flows)(
  "does not activate a new $id credential after disposal during its durable write",
  async (flow) => {
    const answers = nativeAnswers({ body: flow.body });
    stageDisposal(answers.transport);
    await expect(flow.configure(answers.transport)).rejects.toThrow(
      "runtime disposed",
    );
    expect(answers.fetch).toHaveBeenCalledTimes(1);
    expect(readDeviceRows()).toEqual([]);
  },
);
it.each(flows)(
  "preserves the previous $id proof if reverification is disposed during its durable write",
  async (flow) => {
    const answers = nativeAnswers({ body: flow.body }, { body: flow.body });
    const saved = await flow.configure(answers.transport);
    stageDisposal(answers.transport);
    await expect(
      flow.verify(saved.connectionId, answers.transport),
    ).rejects.toThrow("runtime disposed");
    expect(answers.fetch).toHaveBeenCalledTimes(2);
    expect(readNativeConnector(saved.connectionId)).toEqual(saved);
  },
);

it.each(flows)(
  "persists a real uploaded PNG above the text limit for $provider",
  async (route) => {
    expect(nativeUploadedIcon.length).toBeGreaterThan(4096);
    const provider = nativeAnswers({ body: route.body });
    const saved = await route.configure(provider.transport, {
      icon: nativeUploadedIcon,
      token: "private-native-key",
    });
    expect(
      loadNativeConnectorRecord(saved.connectionId)?.configuration.icon,
    ).toBe(nativeUploadedIcon);
    expect(readNativeConnector(saved.connectionId)?.status).toBe("connected");
    expect(provider.fetch).toHaveBeenCalledTimes(1);
  },
);
it.each(flows)(
  "rejects a $provider image that reflects its secret before provider egress",
  async (route) => {
    const secret = "iVBORw0KGgo";
    const provider = nativeAnswers({ body: route.body });
    await expect(
      route.configure(provider.transport, {
        icon: nativeUploadedIcon,
        token: secret,
      }),
    ).rejects.toThrow("expected response");
    expect(provider.fetch).not.toHaveBeenCalled();
  },
);
it("retains provider text limits and rejects external or oversized icons", () => {
  expect(() => safeProviderText("x".repeat(4097), {})).toThrow(
    "expected response",
  );
  expect(() =>
    safeNativeConnectorIcon("https://evil.test/icon.png", {}),
  ).toThrow("expected response");
  expect(() =>
    safeNativeConnectorIcon(nativeUploadedIcon.repeat(350), {}),
  ).toThrow("expected response");
});
it("rejects manual Vault names that expose the retained provider token before lookup", async () => {
  const provider = nativeAnswers();
  await expect(
    configureNativeLocalInstance(
      {
        providerId: "vault",
        displayName: "hvs.private-token",
        icon: "",
        endpoint: "https://vault.example.org",
        namespace: "",
        apiKey: "hvs.private-token",
      },
      provider.transport,
    ),
  ).rejects.toThrow("expected response");
  expect(provider.fetch).not.toHaveBeenCalled();
});
