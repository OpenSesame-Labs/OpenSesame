import { expect, it, vi } from "vitest";
import {
  discoverProvider,
  providerOptions,
} from "../entrypoints/options/provider";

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

it("requests only the entered site and never fetches after denial, an edit or an invalid address", async () => {
  const request = vi.fn(async () => false);
  const get = vi.fn(async () => Response.json({}));
  expect(await discoverProvider(site + "/path", request, () => true, get)).toBe(
    "invalid",
  );
  expect(request).not.toHaveBeenCalled();
  expect(await discoverProvider(site, request, () => true, get)).toBe("denied");
  expect(request).toHaveBeenCalledWith({ origins: [site + "/*"] });
  request.mockRejectedValueOnce(new Error("cancelled"));
  expect(await discoverProvider(site, request, () => true, get)).toBe("denied");
  request.mockResolvedValue(true);
  expect(await discoverProvider(site, request, () => false, get)).toBe("stale");
  expect(get).not.toHaveBeenCalled();
  await discoverProvider(site, request, () => true, get);
  expect(get).toHaveBeenCalledTimes(2);
});
