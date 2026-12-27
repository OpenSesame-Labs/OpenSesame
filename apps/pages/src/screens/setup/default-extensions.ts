/**
 * Optional extensions Default installs on the minimal PWA (ADR 0153):
 * Identity, Connections, Access and everyday item types. Certificates,
 * self-issued OpenID and ambient single sign-on remain choices in Custom.
 */

import type { CapabilityId } from "@opensesame/capability-composition";

export const DEFAULT_EXTENSIONS: readonly CapabilityId[] = [
  "access.authority",
  "connectors.external",
  "identity.federation",
  "identity.local-iam",
  "vault.derived-records",
  "vault.passkey-records",
];
