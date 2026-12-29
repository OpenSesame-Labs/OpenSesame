/** @vitest-environment jsdom */
import { getBundledProviders } from "@opensesame/app-core/lib/embedded-catalog.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import {
  act,
  cleanup,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { vaultHooksSeams } from "../../lib/vault/hooks.js";
import {
  awsKmsOn,
  gcpKmsOn,
  headerWithRecords,
} from "../settings/vault-protection-fixtures.test-support.js";
import { emptyAwsKmsForm } from "./AwsKmsConnectFields.js";
import {
  AwsKmsConnectPanel,
  awsKmsConnectDependencies as aws,
} from "./AwsKmsConnectPanel.js";
import { mountConnectorSettings } from "./connect/connector-mount.test-support.js";
import { emptyGcpKmsForm } from "./GcpKmsConnectFields.js";
import {
  GcpKmsConnectPanel,
  gcpKmsConnectDependencies as gcp,
} from "./GcpKmsConnectPanel.js";
import { declareConnectionsTutorial } from "./tutorial.test-support.js";
import { useAwsKmsConnect } from "./useAwsKmsConnect.js";
import { useGcpKmsConnect } from "./useGcpKmsConnect.js";

declareConnectionsTutorial();
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const field = screen.getByLabelText;
const ok = expect.objectContaining({ tone: "ok" });
const keyArn =
  "arn:aws:kms:us-east-1:123456789012:key/12345678-1234-1234-1234-123456789012";
const awsConfig = {
  keyArn,
  region: "us-east-1",
  accessKeyId: "AKIATESTACCESSKEY1",
  secretAccessKey: "sealed-secret",
  sessionToken: null,
  label: null,
  configVersion: "1",
};
type User = ReturnType<typeof userEvent.setup>;

const amazon = {
  id: "aws-kms",
  title: "AWS KMS",
  short: "AWS KMS",
  fields: [
    "key_arn",
    "region",
    "access_key_id",
    "secret_access_key",
    "session_token",
  ],
  Panel: AwsKmsConnectPanel,
  keyLabel: /Key ARN/,
  scopeLabel: /^Region/,
  protector: () => awsKmsOn(keyArn),
  setup(saved: boolean) {
    vi.spyOn(aws, "readAwsKmsConfig").mockResolvedValue(
      saved
        ? awsConfig
        : {
            ...emptyAwsKmsForm(),
            label: null,
            sessionToken: null,
            configVersion: "0",
          },
    );
    vi.spyOn(aws, "clearAwsKmsConfig").mockResolvedValue(undefined);
    return vi.spyOn(aws, "writeAwsKmsConfig").mockResolvedValue(awsConfig);
  },
  async fill(user: User) {
    await user.type(field(this.keyLabel), keyArn);
    await user.type(field(this.scopeLabel), awsConfig.region);
    await user.type(field(/Access key ID/), awsConfig.accessKeyId);
    await user.type(field(/Secret access key/), "super-secret-value");
  },
  useModel(onFlash: Parameters<typeof useAwsKmsConnect>[0]) {
    const model = useAwsKmsConnect(onFlash);
    const other = keyArn.replace("12345678-", "aaaaaaaa-");
    return { ...model, replace: () => model.setField("keyArn", other) };
  },
  rotation: "credentials",
  rotate: (user: User) =>
    user.type(field(/^Secret access key \(/), "rotated-secret"),
  entered: { keyArn, secretAccessKey: "super-secret-value" },
  rotated: { keyArn, secretAccessKey: "rotated-secret" },
};

const keyName =
  "projects/demo-project/locations/us-central1/keyRings/ring/cryptoKeys/vault-root";
const serviceAccountJson = JSON.stringify({
  type: "service_account",
  client_email: "wrap@demo-project.iam.gserviceaccount.com",
});
const gcpConfig = {
  keyName,
  projectId: "demo-project",
  serviceAccountJson,
  label: null,
  configVersion: "1",
};
async function pasteCredential(user: User) {
  await user.click(field(/Service account JSON/));
  await user.paste(serviceAccountJson);
}
const google = {
  id: "gcp-kms",
  title: "Google Cloud KMS",
  short: "GCP KMS",
  fields: ["crypto_key_name", "project_id", "service_account_json"],
  Panel: GcpKmsConnectPanel,
  keyLabel: /Crypto key/,
  scopeLabel: /Project ID/,
  protector: () => gcpKmsOn(keyName),
  setup(saved: boolean) {
    vi.spyOn(gcp, "readGcpKmsConfig").mockResolvedValue(
      saved
        ? gcpConfig
        : { ...emptyGcpKmsForm(), label: null, configVersion: "0" },
    );
    vi.spyOn(gcp, "clearGcpKmsConfig").mockResolvedValue(undefined);
    return vi.spyOn(gcp, "writeGcpKmsConfig").mockResolvedValue(gcpConfig);
  },
  async fill(user: User) {
    await user.type(field(this.keyLabel), keyName);
    await user.type(field(this.scopeLabel), gcpConfig.projectId);
    await pasteCredential(user);
  },
  useModel(onFlash: Parameters<typeof useGcpKmsConnect>[0]) {
    const model = useGcpKmsConnect(onFlash);
    const other = keyName.replace("vault-root", "other");
    return { ...model, replace: () => model.setField("keyName", other) };
  },
  rotation: "the service account",
  rotate: pasteCredential,
  entered: { keyName, serviceAccountJson },
  rotated: { keyName, serviceAccountJson },
};

describe.each([amazon, google])("$title connector", (provider) => {
  const { Panel, title, short, keyLabel, scopeLabel } = provider;
  const save = { name: `Save ${title}` };
  const remove = { name: `Remove ${title} configuration` };
  const protection = "Protects this vault's key";

  function setup(state: "new" | "saved" | "enrolled") {
    vi.spyOn(vaultHooksSeams, "useVault").mockReturnValue({
      ...vaultStore.getSnapshot(),
      status: "unlocked",
      tomb: "personal",
      guest: false,
      header:
        state === "enrolled" ? headerWithRecords([provider.protector()]) : null,
    });
    const write = provider.setup(state !== "new");
    return { write, onFlash: vi.fn() };
  }
  function mount(state: Parameters<typeof setup>[0]) {
    const spies = setup(state);
    render(<Panel onFlash={spies.onFlash} />);
    return spies;
  }
  function bundledProvider() {
    const bundled = getBundledProviders().find((row) => row.id === provider.id);
    if (!bundled) throw new Error(`Missing provider ${provider.id}`);
    return bundled;
  }
  it(`ships configuration fields on the bundled ${short} provider`, () => {
    const bundled = bundledProvider();
    expect(bundled.displayName).toBe(title);
    expect(bundled.configured).toBe(true);
    expect(bundled.configurationFields?.map((field) => field.name)).toEqual(
      provider.fields,
    );
  });
  it(`renders the ${short} panel on the connector settings page`, () => {
    setup("new");
    mountConnectorSettings(bundledProvider());
    expect(screen.getByRole("heading", { name: "Connect" })).toBeTruthy();
    expect(field(keyLabel)).toBeTruthy();
    expect(screen.queryByText(/connects over OAuth/i)).toBeNull();
  });
  it("seals credentials from the panel", async () => {
    const user = userEvent.setup();
    const { write, onFlash } = mount("new");
    await provider.fill(user);
    await user.click(screen.getByRole("button", save));
    expect(write).toHaveBeenCalledWith(
      "personal",
      expect.objectContaining(provider.entered),
    );
    expect(onFlash).toHaveBeenCalledWith(ok);
  });
  describe("with a saved configuration", () => {
    it("draws no Remove key before anything is configured", async () => {
      mount("new");
      await screen.findByRole("button", save);
      expect(screen.queryByRole("button", remove)).toBeNull();
    });
    it("draws an enabled Remove key once configured and unenrolled", async () => {
      mount("saved");
      const button = await screen.findByRole("button", remove);
      expect(button.hasAttribute("disabled")).toBe(false);
    });
    it("draws no Remove key while a protector on the key is enrolled", async () => {
      mount("enrolled");
      await screen.findByLabelText(protection);
      expect(screen.queryByRole("button", remove)).toBeNull();
    });
    it("draws the key identity read-only while a protector is enrolled", async () => {
      mount("enrolled");
      await screen.findByLabelText(protection);
      for (const label of [keyLabel, scopeLabel])
        expect(field(label).hasAttribute("readonly")).toBe(true);
    });
    it("leaves the key editable when no protector depends on it", async () => {
      mount("saved");
      await screen.findByRole("button", remove);
      expect(field(keyLabel).hasAttribute("readonly")).toBe(false);
    });
    it("refuses a save that would replace an enrolled key", async () => {
      const { write, onFlash } = setup("enrolled");
      const { result } = renderHook(() => provider.useModel(onFlash));
      await waitFor(() => expect(result.current.configured).toBe(true));
      expect(result.current.enrolled).toBe(true);
      act(() => result.current.replace());
      await act(() => result.current.save({ preventDefault: vi.fn() }));
      expect(write).not.toHaveBeenCalled();
      expect(onFlash).toHaveBeenCalledWith(
        expect.objectContaining({ tone: "err" }),
      );
    });
    it(`still rotates ${provider.rotation} for the same enrolled key`, async () => {
      const user = userEvent.setup();
      const { write, onFlash } = mount("enrolled");
      await screen.findByLabelText(protection);
      await provider.rotate(user);
      await user.click(screen.getByRole("button", save));
      expect(write).toHaveBeenCalledWith(
        "personal",
        expect.objectContaining(provider.rotated),
      );
      expect(onFlash).toHaveBeenCalledWith(ok);
    });
  });
});
