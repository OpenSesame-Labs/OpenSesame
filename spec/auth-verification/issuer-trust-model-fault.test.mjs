import { modelFixture } from "./model-fault.fixture.mjs";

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
