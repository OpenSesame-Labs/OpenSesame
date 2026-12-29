import { modelFixture } from "./model-fault.fixture.mjs";

const challenge = modelFixture("WebAuthnChallenge", {
  constants: `CONSTANT Callers = {"first", "second"}\n`,
});
challenge(
  "a valid assertion can reach acceptance",
  "AcceptanceUnreachable",
  /<Issue[\s\S]*<Begin[\s\S]*<Finish/,
);
challenge(
  "a registration challenge can reach a consuming denial",
  "RegistrationDenialUnreachable",
  /<Issue[\s\S]*<Begin[\s\S]*<Finish/,
);
challenge(
  "removing consumption violates one-use custody",
  "SpentCannotReappear",
  /<Begin/,
  ["  /\\ present' = FALSE\n", "  /\\ present' = present\n"],
);
challenge(
  "allowing registration for assertions violates purpose binding",
  "AcceptedPurposeMatches",
  /<Issue[\s\S]*<Begin[\s\S]*<Finish/,
  ["requestedPurpose \\in Allowed /\\", "TRUE /\\"],
);

const race = modelFixture("PasskeyCredentialRace", {
  constants: `CONSTANTS\n  Callers = {"first", "second"}\n  MaxGeneration = 2\n  MaxCounter = 1\n`,
});
race(
  "a valid credential can be accepted",
  "AcceptanceUnreachable",
  /<Begin[\s\S]*<Finish/,
);
race(
  "a verification begun before replacement can be rejected",
  "ReplacementRejectionUnreachable",
  /<Begin[\s\S]*<Remove[\s\S]*<Register[\s\S]*<Finish/,
);
race(
  "omitting the generation check accepts a replacement credential",
  "AcceptedLiveAtConfirmation",
  /<Begin[\s\S]*<Remove[\s\S]*<Register[\s\S]*<Finish/,
  [
    "current == present /\\ generation = readGeneration[c]",
    "current == present",
  ],
);
race(
  "omitting the owner check allows unauthorized removal",
  "RemovalWasAuthorized",
  /<Remove/,
  ["/\\ present /\\ person = owner", "/\\ present"],
);
race(
  "omitting counter advancement permits duplicate positive counters",
  "PositiveCounterSpentOncePerGeneration",
  /<Finish/,
  ["(nextCounter > 0 /\\ counter < nextCounter)", "(nextCounter > 0)"],
);

const custody = modelFixture("SamlReplayCustody", {
  constants: `CONSTANTS\n  Ids = {"id-x", "id-y"}\n  Capacity = 2\n  MaxTime = 3\n`,
});
custody(
  "an unexpired assertion can be accepted",
  "AcceptanceUnreachable",
  /<Claim/,
);
custody(
  "a restart permits replay in volatile custody even without advancing time",
  "NoReplayAcrossRestartOrExpiry",
  /<Claim[\s\S]*<Restart[\s\S]*<Claim/,
  [
    "Spec == Init /\\ [][Next]_vars",
    "Spec == Init /\\ [][Next]_vars\nFixedTime == Init /\\ [][Restart \\/ (\\E key \\in Keys, expiry \\in 0..MaxTime: Claim(key, expiry))]_vars",
  ],
  "FixedTime",
);
custody(
  "accepting a retained replay violates custody",
  "RetainedReplayDenied",
  /<Claim[\s\S]*<Claim/,
  ["key \\notin active /\\", "TRUE /\\"],
);
custody(
  "accepting a full store violates its capacity bound",
  "CapacityRespected",
  /<Claim/,
  ["Cardinality(active) < Capacity", "Cardinality(active) <= Capacity"],
);
custody(
  "acceptance at expiry violates the deadline policy",
  "ExpiredAssertionDenied",
  /<Claim/,
  ["accepted == expiry > now", "accepted == expiry >= now"],
);
