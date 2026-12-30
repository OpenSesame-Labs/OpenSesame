import { mintVaultKey } from "@opensesame/vault-core";
import { describe, expect, it } from "vitest";
import * as aws from "./aws-kms-config.js";
import * as gcp from "./gcp-kms-config.js";
import { kvDelete } from "./kv.js";
import {
  INDEX_PATH,
  lockAllTombs,
  PERSONAL_TOMB as tomb,
  tombFileKey,
  unlockTomb,
  vfsFlush,
} from "./vfs.js";

const KEY_ARN =
  "arn:aws:kms:us-east-1:123456789012:key/12345678-1234-1234-1234-123456789012";

const KEY_NAME =
  "projects/demo-project/locations/us-central1/keyRings/ring/cryptoKeys/vault-root";
const SERVICE_ACCOUNT = JSON.stringify({
  type: "service_account",
  client_email: "wrap@demo-project.iam.gserviceaccount.com",
  private_key:
    "-----BEGIN PRIVATE KEY-----\\nMIIE\\n-----END PRIVATE KEY-----\\n",
});

const awsKey = { keyArn: KEY_ARN, accessKeyId: "AKIATESTACCESSKEY1" };
const gcpKey = { keyName: KEY_NAME, projectId: "demo-project" };
const update = { label: "Prod wrap 2", keepExistingSecret: true };
const empty = { label: null, configVersion: "0" };

const publicFields = {
  hasSecret: true,
  label: "Prod wrap",
  configVersion: "1",
};

function configTest(name: string, path: string, verify: () => Promise<void>) {
  describe(name, () => {
    it("seals credentials and hides the secret in the public view", async () => {
      await vfsFlush();
      lockAllTombs();
      kvDelete(tombFileKey(tomb, path));
      kvDelete(tombFileKey(tomb, INDEX_PATH));
      const { vaultKey } = await mintVaultKey();
      unlockTomb(tomb, vaultKey);
      await verify();
    });
  });
}

configTest("aws-kms config", aws.AWS_KMS_CONFIG_PATH, async () => {
  await expect(
    aws.writeAwsKmsConfig(tomb, {
      ...awsKey,
      keyArn: "arn:aws:kms:us-east-1:123456789012:alias/prod",
      secretAccessKey: "secret",
    }),
  ).rejects.toThrow(/alias/);
  const saved = await aws.writeAwsKmsConfig(tomb, {
    ...awsKey,
    secretAccessKey: "super-secret-value",
    sessionToken: "temp-token",
    label: "Prod wrap",
  });
  expect(saved).toMatchObject({
    ...awsKey,
    region: "us-east-1",
    configVersion: "1",
  });
  expect(aws.toAwsKmsPublic(saved)).toEqual({
    ...awsKey,
    ...publicFields,
    region: "us-east-1",
    hasSessionToken: true,
  });
  await expect(aws.readAwsKmsConfig(tomb)).resolves.toEqual(saved);
  const updated = await aws.writeAwsKmsConfig(tomb, {
    ...awsKey,
    ...update,
    secretAccessKey: "",
  });
  expect(updated).toMatchObject({
    secretAccessKey: "super-secret-value",
    configVersion: "2",
    label: "Prod wrap 2",
  });
  await aws.clearAwsKmsConfig(tomb);
  await expect(aws.readAwsKmsConfig(tomb)).resolves.toEqual({
    ...empty,
    keyArn: "",
    region: "",
    accessKeyId: "",
    secretAccessKey: "",
    sessionToken: null,
  });
});

configTest("gcp-kms config", gcp.GCP_KMS_CONFIG_PATH, async () => {
  await expect(
    gcp.writeGcpKmsConfig(tomb, {
      keyName: "projects/demo",
      serviceAccountJson: SERVICE_ACCOUNT,
    }),
  ).rejects.toThrow(/cryptoKeys/);
  const saved = await gcp.writeGcpKmsConfig(tomb, {
    ...gcpKey,
    serviceAccountJson: SERVICE_ACCOUNT,
    label: "Prod wrap",
  });
  expect(saved).toMatchObject({ ...gcpKey, configVersion: "1" });
  expect(gcp.toGcpKmsPublic(saved)).toEqual({ ...gcpKey, ...publicFields });
  await expect(gcp.readGcpKmsConfig(tomb)).resolves.toEqual(saved);
  const updated = await gcp.writeGcpKmsConfig(tomb, {
    ...gcpKey,
    ...update,
    serviceAccountJson: "",
  });
  expect(updated).toMatchObject({
    serviceAccountJson: SERVICE_ACCOUNT,
    configVersion: "2",
    label: "Prod wrap 2",
  });
  await gcp.clearGcpKmsConfig(tomb);
  await expect(gcp.readGcpKmsConfig(tomb)).resolves.toEqual({
    ...empty,
    keyName: "",
    projectId: "",
    serviceAccountJson: "",
  });
});
