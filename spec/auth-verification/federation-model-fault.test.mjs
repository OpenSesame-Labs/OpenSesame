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

const binding = modelFixture("FederatedTrustBinding");
binding(
  "a matching organization flow can complete",
  "MatchingAcceptanceUnreachable",
  /<Complete/,
);
binding(
  "an organization-to-visitor rebound is rejected",
  "ReboundRejectionUnreachable",
  /<Complete/,
);
binding(
  "omitting source binding admits a different authority",
  "AcceptedSourceBound",
  /<Complete/,
  [
    "exact == startedSource = currentSource /\\ startedId = currentId",
    "exact == startedId = currentId",
  ],
);
binding(
  "omitting record identity admits a replacement record",
  "AcceptedIdBound",
  /<Complete/,
  [
    "exact == startedSource = currentSource /\\ startedId = currentId",
    "exact == startedSource = currentSource",
  ],
);
binding(
  "allowing legacy dynamic trust grants new authority",
  "LegacyCannotGainDynamicTrust",
  /<Complete/,
  [
    'legacy == startedSource = "legacy" /\\ currentSource = "static"',
    'legacy == startedSource = "legacy"',
  ],
);
binding(
  "omitting pending-kind binding admits an OAuth2 cookie to OIDC",
  "AcceptedPendingIsOidc",
  /<Complete/,
  ['pendingKind = "oidc" /\\ currentKind = "oidc"', 'currentKind = "oidc"'],
);
binding(
  "omitting authority-kind binding admits an OAuth2 provider",
  "AcceptedAuthorityIsOidc",
  /<Complete/,
  ['pendingKind = "oidc" /\\ currentKind = "oidc"', 'pendingKind = "oidc"'],
);
binding(
  "omitting provenance cardinality admits ambiguous authority",
  "AcceptedHasSingleProvenance",
  /<Complete/,
  [
    "                       /\\ provenanceCount <= 1 /\\ (exact \\/ legacy)",
    "                       /\\ (exact \\/ legacy)",
  ],
);

const issuer = modelFixture("IssuerTrustResolution");
issuer(
  "a suspended organization can fall through to an active visitor issuer",
  "SuspendedOrgWithByoUnreachable",
  /<ReadStatic[\s\S]*<ReadOrg[\s\S]*<ReadByo/,
);
issuer(
  "organization trust can become stale after resolution",
  "RevokedAfterResolutionUnreachable",
  /<ReadStatic[\s\S]*<ReadOrg[\s\S]*<ChangeOrg/,
);
issuer(
  "skipping a static provider violates its precedence",
  "StaticPrecedes",
  /<ReadStatic/,
  [
    '/\\ phase\' = IF staticTrusted THEN "done" ELSE "org"\n  /\\ result\' = IF staticTrusted THEN "static" ELSE "pending"',
    '/\\ phase\' = "org"\n  /\\ result\' = "pending"',
  ],
);
issuer(
  "admitting an inactive organization violates admission",
  "OrgWasAdmitted",
  /<ReadOrg/,
  [
    'eligible == orgState = "active" /\\ orgApproved',
    "eligible == orgApproved",
  ],
);
issuer(
  "bypassing an eligible organization violates its precedence",
  "OrgPrecedesByo",
  /<ReadOrg/,
  ['eligible == orgState = "active" /\\ orgApproved', "eligible == FALSE"],
);
issuer(
  "admitting a disabled visitor issuer violates its state check",
  "ByoWasActive",
  /<ReadByo/,
  ['IF byoState = "active" THEN "byo"', 'IF byoState # "absent" THEN "byo"'],
);
