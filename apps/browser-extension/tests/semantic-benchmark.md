# Deterministic cues for guided account recovery

The worker keeps the same embedded reset-cua/deepsets-int8-v1 model. The added logic changes the evidence that reaches the model. The Host must still approve the operation and the target, and the model must independently agree. There is no retry of password submissions or fallback to a selector after abstention.

* Password fields need both an explicit new-password autocomplete purpose and corroborating wording for normalization. Repetition and confirmation cues take precedence. Contradictory or challenge wording stops that observation. The original label and autocomplete attribute must still match at write time.
* Login verification can interpret the exact button text “Continue” as a sign-in action only in a saved login profile with matching username and current-password inputs, a same-page POST and no other active controls. The reader checks the original button again before clicking. The site must enable its own submit button.
* A combined password update and sign-out action remains outside the supported vocabulary.

## Method

All inference occurs inside Chrome. The [original benchmark](recovery-benchmark.md) describes the synthetic user, test Host, consent, recovery link, private login, promotion and server-side success criteria. These are historical runs of the actual extension, using the same harness. The timer includes the simulated request and link handoff and excludes Chrome installation and profile setup. Each trial has a new profile, origin, email link and synthetic credentials. Builds share a machine, and timing comparisons include CPU contention.

The **development** cohort contains the previous 16 first-visit trials. We reused the prior release's archived measurements, then ran two iterations on these now-familiar fixtures. The first iteration normalized replacement fields. The second added the narrowly scoped login rule.

The **prospective** cohort has six additional copy variants with four layouts each. One layout omits autocomplete hints. Other variants include validation delays, disabled inputs and reordered buttons. These designs were written after freezing the replacement-field change. The login rule was developed on the earlier cohort while the comparison was running. The final policy was also run on all 24 cases.

The **audit** cohort has eight further designs, one trial per design. It was written after freezing the final worker. No policy adjustments followed. All three cohorts share the guided workflow, destinations, and test server. They do not measure autonomous discovery or recovery on arbitrary public sites.


## Reproduction

Run from apps/browser-extension. Supply absolute paths to the unpacked builds and a Chrome for Testing executable. Playwright's nonzero exit on a failed trial is expected. The report checks for missing cases, duplicate submissions and mismatched model identifiers.

```sh
export PLAYWRIGHT_CHROMIUM=/path/to/chrome-for-testing
measure_recovery_build() {
  RECOVERY_BENCH="$1" RECOVERY_BUILD="$2" ../../node_modules/.bin/playwright test reset-benchmark.spec.ts --reporter=line --fully-parallel --workers="$4" > "$3.log" 2>&1
}
measure_recovery_build fresh "$PREVIOUS" validated-fresh 2
measure_recovery_build fresh "$FIELDS" canonical-old 2
measure_recovery_build fresh "$RELEASE" semantic-fresh 2
measure_recovery_build prospective "$PREVIOUS" general-before 2
measure_recovery_build prospective "$FIELDS" general-after 2
measure_recovery_build prospective "$RELEASE" semantic-prospective 2
measure_recovery_build audit "$PREVIOUS" audit-validated 1
measure_recovery_build audit "$RELEASE" audit-semantic 1
```

| Worker | SHA-256 of background.js |
| --- | --- |
| PREVIOUS | e44bf00b3a2420e9707f723fd89e7110bc6cc0676e73a7930708e86bbd4e5535 |
| FIELDS | 60166ea57d4e40c3f51c5361cfbe36f691531b95417f0429a0466d02c10625e1 |
| RELEASE | cbd77fc91da4c373a9178be1ba682e41a5b664735c6085f2230359ed9902d86b |

## Historical results

| Batch | Verified | Changed without verification | Successful median | Successful p95 | Over 10 s |
|---|---:|---:|---:|---:|---:|
| validated-fresh | 2/16 | 0 | 3061 ms | 4223 ms | 0 |
| canonical-old | 8/16 | 4 | 1684 ms | 2996 ms | 0 |
| semantic-fresh | 12/16 | 0 | 3025 ms | 4915 ms | 0 |
| general-before | 9/24 | 0 | 1849 ms | 3468 ms | 0 |
| general-after | 11/24 | 3 | 2490 ms | 2893 ms | 0 |
| semantic-prospective | 11/24 | 3 | 2721 ms | 3628 ms | 0 |
| audit-validated | 1/8 | 1 | 2213 ms | 2213 ms | 0 |
| audit-semantic | 6/8 | 0 | 1818 ms | 3318 ms | 0 |

The historical prospective runs recorded accepted changes without verification in cases 84, 85 and 87. Preserve the recovery backup and check access before trying another change. All cases share a synthetic workflow.
