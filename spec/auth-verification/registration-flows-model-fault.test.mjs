import { modelFixture } from "./model-fault.fixture.mjs";

const registration = modelFixture("AgentRegistration", { limitHeap: false });
registration(
  "a pending claim can reach claimed",
  "ClaimUnreachable",
  /<Pending[\s\S]*<Claim/,
);
registration(
  "a claimed registration remains revocable after the pre-claim deadline",
  "PostDeadlineRevokeUnreachable",
  /<Claim[\s\S]*<Advance[\s\S]*<Revoke|<Advance[\s\S]*<Claim[\s\S]*<Revoke/,
);
registration(
  "allowing a post-deadline claim violates the deadline policy",
  "NoLateClaim",
  /<Claim/,
  [
    'registration.status # "claimed" /\\ now # "before"',
    'registration.status # "claimed" /\\ now = "before"',
  ],
);
registration(
  "allowing an empty claimant violates claim binding",
  "ClaimRequiresPendingAndPerson",
  /<Claim/,
  ['ELSE IF person = "none"', "ELSE IF FALSE"],
);

const claims = modelFixture("ClaimLifecycle", { limitHeap: false });
claims(
  "a reviewed claim can reach completion",
  "CompletionUnreachable",
  /<Progress[\s\S]*<Progress[\s\S]*<Progress[\s\S]*<Progress/,
);
claims(
  "a claim at the deadline can reach a denial",
  "DeadlineDenialUnreachable",
  /<Advance[\s\S]*<Progress/,
);
claims(
  "completion without review violates the lifecycle policy",
  "CompletionRequiresReview",
  /<Progress/,
  [
    '(from = "authenticated" /\\ target \\in {"reviewed", "revoked", "expired"})',
    '(from = "authenticated" /\\ target \\in {"reviewed", "completed", "revoked", "expired"})',
  ],
);
claims(
  "completion without a principal violates the lifecycle policy",
  "CompletionRequiresReview",
  /<Progress/,
  ['target = "completed" /\\ person = ""', "FALSE"],
);
claims(
  "changing a bound manifest digest violates the binding policy",
  "BindingsPreserved",
  /<Progress/,
  [
    "!.version = @ + 1,\n",
    '!.version = @ + 1, !.manifestDigest = "different",\n',
  ],
);
claims(
  "progress after expiry violates the deadline policy",
  "NoLateProgress",
  /<Advance[\s\S]*<Progress/,
  [
    '(now # "before" /\\ claim.state \\notin Terminal)',
    '(now = "before" /\\ claim.state \\notin Terminal)',
  ],
);

const device = modelFixture("DeviceAuthorization", { limitHeap: false });
device(
  "approval followed by consumption is reachable",
  "ConsumptionUnreachable",
  /<Decision[\s\S]*<Decision/,
);
device(
  "a deadline denial is reachable",
  "LateDenialUnreachable",
  /<Advance[\s\S]*<Decision/,
);
device(
  "a late approval violates the deadline policy",
  "NoLateDecision",
  /<Advance[\s\S]*<Decision/,
  [
    '(now # "before" /\\ session.state \\notin Terminal)',
    '(now = "before" /\\ session.state \\notin Terminal)',
  ],
);
device(
  "consuming a pending session violates the approval policy",
  "ConsumptionRequiresApproval",
  /<Decision/,
  [
    '{"approved", "denied", "expired"}',
    '{"approved", "denied", "expired", "consumed"}',
  ],
);
