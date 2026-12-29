# Starting, parallelizing, and shipping a task — full procedure

Full procedure moved from `AGENTS.md` §9. `AGENTS.md` §9 keeps the generic sequence. Machine-specific paths, personal identities, and transient checkout names from the original text have been replaced with placeholders.

## 9. Starting, parallelizing, and shipping a task

Every new goal follows this sequence. It applies to interactive sessions and
to the standing routines in `ops/routines/` (`docs/contributing/agent-routines.md`).

### Worktree

Fetch `origin/main`, then:

```bash
git worktree add -b <branch> <worktree-dir> origin/main
```

`git worktree` shares this clone's object database. Do not `git clone` a
second full copy of the repository, and do not nest the worktree inside
the primary checkout or commit it as files of that checkout. Leave
a checkout with `MERGE_HEAD` set alone: do not commit, abort, or finish that
merge to make room for the task. One task, one branch stack. Leave unrelated
dirty worktrees untouched.

### Shared caches

The disk stays near full. A new worktree gets source only.

- npm: install with the existing store (`npm config get cache`, the user store
  under `~/.local/share/npm/store`). `npm install` hardlinks from that
  store. Do not copy `node_modules` from another checkout.
- Cargo: `CARGO_TARGET_DIR=$HOME/.cache/packages/cargo-target` on every
  `cargo` invocation, in every worktree. Do not create a
  per-worktree `target/`.
- Playwright browsers stay in the existing browser cache. Do not download a
  second browser pack for a worktree.
- Skip `npm install` and Rust builds unless the task's checks need them.

### Swarm

Independent slices run together as a workflow (the standing entry point is
the `task-swarm.rhai` Grok workflow (OpenSesame Labs dotfiles), or a task-specific script when the slices
are fixed). Each slice is one agent
with a self-contained prompt and a disjoint set of files. Agents write only
inside the task worktree. The parent integrates, reviews, and is the only
one who opens pull requests.

### Incremental commits and stacked pull requests

One logical slice per commit. A multi-slice task is a stack: the first pull
request targets `main`, and each next pull request targets the previous
branch.

Keep each layer independently buildable and releasable. Count each direct
child directory of `apps/`, `crates/`, `packages/` and `examples/` separately,
plus individual workspace tools and test packages (see
[`pr-scope-gate.mjs`](../../scripts/quality/pr-scope-gate.mjs)). Deletions and
both sides of a move count. Split a package move into separate layers.
Include only directly related shared files. If a breaking change would
break the build, first remove the dependency in the consumer, then change
the provider and reconnect the consumer in a later PR. Before v1, never
bridge the gap with compatibility code. Never require synchronized releases.

At each restack and review, check the [pre-v1 rule](../../AGENTS.md#no-legacy-support-before-v1).
Reject legacy support in both the implementation and its tests. Update stale
callers, examples and test data to use the current contract.

Use [GitHub stacked pull requests](https://docs.github.com/en/pull-requests/reference/stacked-prs-cli-commands)
in the same repository. For example, with two existing branches in order
from bottom to top, use a current GitHub CLI and run the following.

```bash
gh extension install github/gh-stack  # once
gh stack init --base main provider consumer
git config --local branch.consumer.prBase refs/heads/provider
gh stack submit --auto
gh stack view
```

The hook defaults to `origin/main`. Set `branch.<child>.prBase` for each
upper branch to its immediate local parent before pushing. The setting only
selects the local diff. GitHub CI uses the PR's base and head SHAs and checks
native stack membership for non-main targets when marked ready. A title, label or branch
chain alone is insufficient. Check the stack in GitHub after submission and
rerun CI if the opening event preceded stack registration. For forks, land
one independent PR at a time since GitHub cannot stack across forks.

`--auto` opens drafts. Complete each description and mark only the bottom
ready. After it squash-merges, rebase just the next layer onto updated
`origin/main`, retarget to `main`, clear its local override with
`git config --local --unset branch.consumer.prBase` (substitute the promoted
branch), and resubmit. Verify the new diff before marking it ready.

Only the bottom of a stack runs CI. Open every pull request above it as a
draft: a draft runs no suite, and the required checks fail on it by
design so a draft's head SHA can never read green. Mark a pull request ready
for review (`ready_for_review` starts CI) only once the one below has merged
and you have restacked it. Push at checkpoints, not per file: each push to an
open, non-draft pull request restarts CI.

Commit on the pull request's own branch. The required attribution check
(`scripts/lib/pr-agent-attribution.mjs`) wants two things of every commit a
pull request introduces: GitHub shows it as verified, and it carries a
recognised author or co-author trailer. A commit signed with a key registered
to a GitHub account is verified, so sign with that key and push; no replay is
needed. `createCommitOnBranch` also produces a verified commit, directly on
the pull request branch.

Do not replay a branch onto a `-signed` twin or a staging branch as a matter
of course. Each replay leaves the branch it copied behind, and nothing deletes
it. A replay is only for commits GitHub shows as unverified (a session with no
registered signing key) or that claim Grok without Grok Build proof in the
message. `land-signed-stack.mjs` handles those: it appends
`Co-authored-by: Grok <noreply@x.ai>` because `createCommitOnBranch` cannot
set author, with `expectedHeadOid` at `origin/main` for the first commit and
the previous commit after that. It writes to `<branch>-signed` and never
deletes anything, so whoever runs it deletes the source branch once the
replayed tree is reported equal. The local git identity, when a tool needs
one, is your own configured identity and signing key; it is never recorded in
repository files.

### Branches

A task owns every branch it pushes, and none of them outlives the task.
Auto-delete removes exactly one kind of branch: the head of a pull request
that merges. Everything else stays until someone deletes it.

- One branch per pull request, and no second copy of it under another name.
- Restack in place. Rewrite the pull request's own branch
  (`--force-with-lease`, on a branch you created) and keep the same pull
  request. A new branch per attempt (`-v2`, `-restack`, a dated suffix) closes
  the old pull request and strands its branch.
- Verify on the pull request branch, through its own CI. Do not push `review/`,
  `work/` or other scratch branches to `origin` to run a check. Where a check
  truly needs a scratch branch, delete it as soon as its result is read.
- A tool that creates a signing, staging or replay ref deletes that ref before
  it exits, whether it succeeded or failed.
- When you close a pull request without merging, delete its branch. The
  commits stay reachable at `refs/pull/<n>/head`, so nothing is lost.
- A session that cannot delete a remote ref, such as a cloud session that
  pushes only to its own branch, pushes no branch except its pull request
  branch.
- A Dependabot pull request merges from Dependabot's own branch. The
  attribution check accepts Dependabot's commits. When a bump touches a file
  the exposure matrix fingerprints, push the reviewed fingerprint update onto
  that same branch. Do not copy the bump to another branch and close
  Dependabot's pull request: that strands its branch.

### After each commit

Run `df -h /`. Delete scratch under `/tmp` that this commit created, and any
build output that exists only because of that commit. Leave unrelated
worktrees, running local services, and the primary checkout's uncommitted
work in place. Remove a
task worktree only after its branch has been squash-merged and its remote
branch deleted.

A cold Pages build can leave read-only Go module directories. Before removing
a clean, idle task worktree, restore owner write access only to those generated
directories. Run from a different checkout with `worktree` set to the task's
absolute path. Skip the permission change if the cache is shared or symlinked.

```bash
scratch="${worktree:?Set the absolute task worktree path}/.cache/pwa-tailscale-native-http/work"
if test -d "$scratch" && test "$(realpath "$scratch")" = "$scratch"; then
  find "$scratch" -type d \( -path '*/build/cache/mod' -o -path '*/build/cache/mod/*' \) \
    ! -perm -u+w -exec chmod u+w {} +
fi
git worktree remove "$worktree" && test ! -e "$worktree"
```

Check both the directory and `git worktree list`. A failed removal can drop
the registration while leaving files on disk. Inspect any remainder for local
work before removing it.

### Done

When every pull request in the stack is open:

1. Self-review the diff and post that review on each pull request. Resolve
   every review thread opened on the stack.
2. A Copilot review request on this repository returns HTTP 422. CodeRabbit
   does not auto-review while the repository has fewer than 10 stars. The
   self-review is the review that has to land.
3. Squash-merge only after every required check in
   `ops/github/default-branch.json` is green on the current head and the pull
   request is up to date with `main`. The ruleset is squash-only. This is a
   single-maintainer repository, so no second reviewer exists to approve: a
   green pull request merges through the owner's pull-request bypass, which
   the ruleset grants for that purpose. An agent uses that bypass only when
   the owner has told the session to merge, and never to pass a red or pending
   check. A finished pull request left open is how its branch gets stranded.
4. Merge from the bottom of the stack. After each squash, restack the next
   branch in place onto the new `main` and squash-merge it the same way.
5. Remove the finished worktree and delete the local branch and every remote
   branch the task pushed (see Branches). The merged head is deleted for you;
   check that nothing else is left.

User-visible product changes still follow §5 visual evidence and §8 gates.
This section is how the work is hosted. It does not waive those gates.

### Local task queue

`ops/routines/*.md` and `docs/contributing/agent-routines.md` are the local
task queue. Each routine starts with this same worktree, shared-cache, swarm,
stack, disk-check, and squash-merge sequence. A routine that edits the tree
does that work in its own `<worktree-dir>`, with independent findings fanned
out through the `task-swarm.rhai` Grok workflow (OpenSesame Labs dotfiles).
