import { expect, it } from "vitest";
import { vaultMailPage, vaultSecurityPage } from "./vault-app";

it("opens only the configured vault base without carrying credentials", () => {
  expect(vaultSecurityPage("https://vault.example/OpenSesame/")).toBe(
    "https://vault.example/OpenSesame/settings/security#retired-passwords",
  );
  expect(vaultSecurityPage("http://localhost:5180/")).toBe(
    "http://localhost:5180/settings/security#retired-passwords",
  );
});
it.each([
  "javascript:alert(1)",
  "https://user:secret@vault.example/",
  "https://vault.example/?token=secret",
  "http://remote.example/",
  "https://vault.example/#secret",
])("refuses unsafe vault navigation %s", (value) => {
  expect(() => vaultSecurityPage(value)).toThrow();
});
it("keeps the requested site out of the app request and respects its base", () => {
  const page = new URL(
    vaultMailPage("https://vault.example/app", "https://account.example", 125),
  );
  expect(page.pathname).toBe("/app/settings/features/password-reset");
  expect(page.search).toBe("");
  expect(new URLSearchParams(page.hash.slice(1)).get("site")).toBe(
    "https://account.example",
  );
});
