## Summary

<!-- What changed, and why. -->

## Scope

<!-- Name the one package (or repo-only), the single change, and how you verified it independently. For dependent work, link the native GitHub stack and identify this layer. -->

- [ ] This PR can land without coordinating another release. It adds no pre-v1 compatibility path. Tests and fixtures use only current behavior.
- [ ] Any dependent PRs appear together in GitHub’s stack view. Upper PRs are drafts.

## Rollback

<!-- Explain how to undo just this PR without another release and how to confirm recovery. -->

Action:

Verify:

## Checklist

- [ ] This follows [CONTRIBUTING.md](https://github.com/OpenSesame-Labs/OpenSesame/blob/main/CONTRIBUTING.md). Commits are signed, the branch is up to date with `main`, and review threads are resolved so this can squash-merge.
- [ ] Consequential decisions have an ADR in `docs/adr/`.
- [ ] Product copy follows the [brand voice](https://github.com/OpenSesame-Labs/OpenSesame/blob/main/DESIGN.md#brand-voice). I checked the slogan, task labels, warnings and error text where they appear.
- [ ] UI changes include measurements and review links comparing two real builds; before/after media remains temporary.
- [ ] Persisted evidence contains only approved current state under `docs/evidence/<feature>/<project>/<platform>/`, with source and approval provenance. The impacted slot replaces superseded files; unrelated slots and Git history are preserved.
- [ ] Agent-assisted work names the tool and model in the commit message or in Provenance below.

- [ ] Repository footprint checks pass; no run histories, raw review transcripts, caches or duplicate skill installations are added.

## Provenance

<!-- If an agent wrote a significant part of this change, name the tool and model. Otherwise say the work was human-directed. -->
