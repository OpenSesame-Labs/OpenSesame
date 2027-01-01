import "reflect-metadata";
import { X509Certificate, generateKeyPairSync } from "node:crypto";
import { X509CertificateGenerator } from "@peculiar/x509";
import { expect } from "vitest";

/** Each call generates an independent pair and checks the certificate with Node/OpenSSL. */
export async function samlCertificate(name: string, serialNumber = "01") {
  const pair = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const privateKey = pair.privateKey
    .export({ type: "pkcs8", format: "pem" })
    .toString();
  const algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
  const keys = {
    privateKey: await crypto.subtle.importKey(
      "pkcs8",
      new Uint8Array(pair.privateKey.export({ type: "pkcs8", format: "der" })),
      algorithm,
      false,
      ["sign"],
    ),
    publicKey: await crypto.subtle.importKey(
      "spki",
      new Uint8Array(pair.publicKey.export({ type: "spki", format: "der" })),
      algorithm,
      true,
      ["verify"],
    ),
  };
  const generated = await X509CertificateGenerator.createSelfSigned(
    {
      serialNumber,
      name,
      notBefore: new Date(Date.now() - 60000),
      notAfter: new Date(Date.now() + 86400000),
      signingAlgorithm: algorithm,
      keys,
    },
    crypto,
  );
  const der = Buffer.from(generated.rawData);
  const certificate = new X509Certificate(der);
  expect(certificate.verify(pair.publicKey)).toBe(true);
  return {
    privateKey,
    publicKey: pair.publicKey,
    der,
    pem: certificate.toString(),
  };
}
