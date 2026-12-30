import { expect, it, vi } from "vitest";
import {
  PEM_CHAIN,
  expectedTxt,
  fakeAcme,
  jwkThumbprint,
} from "./native-acme.test-support.js";
import {
  beginAcmeOrder,
  finishAcmeOrder,
  registerAcmeAccount,
} from "./native-acme-order.js";
import {
  acmeAccountKey,
  acmeDnsTxtValue,
  acmeOwn,
  generateAcmeAccountJwk,
  openAcme,
} from "./native-acme-protocol.js";

it("makes a P-256 key whose thumbprint is the RFC 7638 one", async () => {
  const text = await generateAcmeAccountJwk();
  const key = await acmeAccountKey(text);
  const jwk = JSON.parse(text);
  expect(key.jwk).toEqual({ crv: "P-256", kty: "EC", x: jwk.x, y: jwk.y });
  expect(key.thumbprint).toBe(jwkThumbprint(jwk));
  // The public half is all that is ever sent: the private member stays out of it.
  expect(JSON.stringify(key.jwk)).not.toContain(jwk.d);
  expect(
    await acmeDnsTxtValue("evaGxfADs6pSRb2LAv9IZf17Dt3juxGJ-PCt92wr-oA", key),
  ).toBe(expectedTxt("evaGxfADs6pSRb2LAv9IZf17Dt3juxGJ-PCt92wr-oA", jwk));
});

it("makes a different key each time", async () => {
  expect(await generateAcmeAccountJwk()).not.toBe(
    await generateAcmeAccountJwk(),
  );
});

it.each([
  "",
  "not json",
  "{}",
  '{"kty":"RSA"}',
  '{"kty":"EC","crv":"P-384","x":"a","y":"b","d":"c"}',
  '{"kty":"EC","crv":"P-256","x":"a","y":"b"}',
  '{"kty":"EC","crv":"P-256","x":"a","y":"b","d":"c"}',
])(
  "will not sign with the saved key %j, and says to connect again",
  async (text) => {
    await expect(acmeAccountKey(text)).rejects.toThrow("connect again");
  },
);

it("holds an address to the CA's host, HTTPS, the /acme/ tree, and nothing else", () => {
  const own = acmeOwn("production");
  expect(own("https://acme-v02.api.letsencrypt.org/acme/new-order")).toBe(true);
  for (const other of [
    "https://acme-staging-v02.api.letsencrypt.org/acme/new-order",
    "http://acme-v02.api.letsencrypt.org/acme/new-order",
    "https://acme-v02.api.letsencrypt.org/directory",
    "https://acme-v02.api.letsencrypt.org/acme/x?y=1",
    "https://acme-v02.api.letsencrypt.org/acme/x#y",
    "https://u:p@acme-v02.api.letsencrypt.org/acme/x",
    "https://acme-v02.api.letsencrypt.org.evil.test/acme/x",
    "https://evil.test/acme/x",
    `https://acme-v02.api.letsencrypt.org/acme/${"a".repeat(600)}`,
    "/acme/new-order",
    "",
    undefined,
    42,
  ])
    expect(own(other)).toBe(false);
});

async function opened(processingPolls: number, retryAfter?: string) {
  const ca = fakeAcme({ publish: true, processingPolls, retryAfter });
  const key = await acmeAccountKey(await generateAcmeAccountJwk());
  const client = await openAcme("staging", key, ca.transport);
  const account = await registerAcmeAccount(client);
  const order = await beginAcmeOrder(client, key, account, ["example.org"]);
  return { client, account, order };
}

it("waits as long as the CA says between looks at an order it is still issuing", async () => {
  const wait = vi.fn(async () => undefined);
  const { client, account, order } = await opened(2);
  const done = await finishAcmeOrder(client, account, order.orderUrl, wait);
  expect(done.chain).toBe(PEM_CHAIN);
  // Retry-After: 1 is a second, in milliseconds, each time the order was not yet valid.
  expect(wait.mock.calls).toEqual([[1000], [1000]]);
});

it("stops asking after a bounded number of looks, and says to try again", async () => {
  const wait = vi.fn(async () => undefined);
  const { client, account, order } = await opened(1000);
  await expect(
    finishAcmeOrder(client, account, order.orderUrl, wait),
  ).rejects.toThrow("Try Finish again");
  expect(wait).toHaveBeenCalledTimes(20);
});

it("never waits longer than ten seconds, whatever Retry-After says", async () => {
  const wait = vi.fn(async () => undefined);
  const { client, account, order } = await opened(1, "86400");
  await finishAcmeOrder(client, account, order.orderUrl, wait);
  expect(wait.mock.calls).toEqual([[10_000]]);
});
