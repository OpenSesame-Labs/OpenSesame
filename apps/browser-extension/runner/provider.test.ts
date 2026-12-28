import { expect, it, vi } from "vitest";
import { providerOptions } from "../entrypoints/options/provider";

const site = "https://account.example";
it("supports native passkey management without exposing credentials", async () => {
  const get = vi.fn(async (url: RequestInfo | URL) =>
    Response.json(
      String(url).endsWith("openid-configuration")
        ? {
            issuer: site,
            authorization_endpoint: site + "/auth",
            jwks_uri: site + "/keys",
          }
        : { manage: site + "/security", enroll: site + "/create" },
    ),
  );
  expect(await providerOptions(site, get)).toMatchObject({
    provider: true,
    manage: site + "/security",
    enroll: site + "/create",
  });
  expect(get).toHaveBeenCalledWith(
    site + "/.well-known/passkey-endpoints",
    expect.objectContaining({ credentials: "omit", redirect: "error" }),
  );
});
it("does not follow metadata to another site or start an OAuth flow", async () => {
  expect(
    await providerOptions(site, async () =>
      Response.json({
        issuer: "https://other.example",
        authorization_endpoint: site + "/auth",
        jwks_uri: site + "/keys",
        manage: "https://other.example/",
        enroll: site + "/join?token=x",
      }),
    ),
  ).toMatchObject({ provider: false, manage: null, enroll: null });
  const get = vi.fn();
  await expect(providerOptions(site + "/other", get)).rejects.toThrow();
  expect(get).not.toHaveBeenCalled();
});
