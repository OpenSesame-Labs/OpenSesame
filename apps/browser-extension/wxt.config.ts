import { defineConfig } from "wxt";

export default defineConfig({
  // Vite's default web target ("modules") includes safari14, and esbuild treats
  // destructuring as unsupported there (a real Safari 14 bug) then fails rather
  // than lowering it — which breaks any dependency shipping plain destructuring.
  // An MV3 extension only ever runs on Chromium/Firefox, so target those.
  vite: () => ({
    build: { target: ["chrome111", "firefox115"] },
  }),
  manifest: ({ browser }) => ({
    ...(browser === "firefox"
      ? {
          browser_specific_settings: {
            gecko: {
              id: "extension@opensesame.local",
              strict_min_version: "128.0",
            },
          },
        }
      : {
          // Stable unpacked ID for the presence check. Public key only.
          key: "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAvwnFzzgKOihpdmWAcrUQq5hpnRa0e/HK+VS+1xGHVIAweDIP81AGFiAoIyfL62Clw1ATUsuFWe2m8C3ONjdVjJaM6DA269wHasDPwC/iEeOxf9HriJprebolHMtzyOJw3i5Ild8HCrwr0cv1fIsdpSZmczOL0qNOlKN1VT/g63NhAYvA1eQtaNc0K3afNG/HAYAXqOl/eoEqEBSUQUsbiDsr+4Y/EjHhNrpHXEwfmfkbeR4LaMkclbynlCMEv3cXVPWPWlmJ3Yk/94dmaA0mqrxuujkR2pW0l8ZM8IIQe7eeQ4Fl1/QSaF+OmN1CWOc1QLPOLq5wJcsZiWvY9hed0wIDAQAB", // gitleaks:allow -- RSA public key
          externally_connectable: {
            matches: [
              "https://opensesame-labs.github.io/*",
              "http://localhost/*",
              "http://127.0.0.1/*",
            ],
          },
        }),
    name: "OpenSesame",
    description: "Check your local connection and sync status",
    permissions: ["storage", "alarms"],
    host_permissions: ["http://127.0.0.1/*", "http://localhost/*"],
    // The local runner (ADR 0076/0079/0082): nothing here is held until a
    // person asks the browser for one origin on the options page, and each
    // grant is given back when its run ends or its arm expires. No content
    // script is declared; page functions are injected on demand.
    optional_permissions: ["scripting"],
    optional_host_permissions: ["https://*/*"],
    content_security_policy: {
      extension_pages: "script-src 'self'; object-src 'self'",
    },
  }),
});
