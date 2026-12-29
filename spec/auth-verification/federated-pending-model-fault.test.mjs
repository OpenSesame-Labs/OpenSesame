import { modelFixture } from "./model-fault.fixture.mjs";

const pending = modelFixture("FederatedPendingIntegrity");
pending(
  "a modern signed cookie can be accepted",
  "ModernAcceptanceUnreachable",
  /<Verify/,
);
pending(
  "a legacy cookie carrying an unbound organization is rejected",
  "LegacyContextRejectionUnreachable",
  /<Verify/,
);
pending(
  "omitting modern payload binding permits context tampering",
  "ModernAcceptBindsPayload",
  /<Alter[\s\S]*<Verify/,
  [
    "core = signedCore /\\\n                       org = signedOrg /\\ byo = signedByo",
    "core = signedCore",
  ],
);
pending(
  "allowing legacy context grants unauthenticated authority",
  "LegacyCannotGrantUnboundContext",
  /<Verify/,
  [
    'core = signedCore /\\\n                       org = "none" /\\ byo = "none"',
    "core = signedCore",
  ],
);
pending(
  "omitting the legacy core binding permits substitution",
  "AcceptedCoreMatches",
  /<Alter[\s\S]*<Verify/,
  ['format = "legacy" /\\ core = signedCore /\\', 'format = "legacy" /\\'],
);
