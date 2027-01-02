# Project rules
- User decision (2027-01-03): the tool receiving the request implements first. Use another tool for independent review when available. For this task Codex implements, reviews and verifies.
- Start work by reading and applying this project file; update it first when project rules change.
- Keep the existing Chueok Time Machine project separate and unchanged.
- Official historical release data and GenRank weekly AI recommendations are different datasets; label scope, period, and sources. Never fabricate rankings.
- No API key, private files, DPAPI blob or personal machine paths in git. Public publication, deployment, submissions and payments require owner approval.

- Current scope: Travel Temperature 365. Distinguish official estimated visitor counts, observed-edition AI recommendations and unknown/future data. Missing values are never zero. Use only lawful documented data interfaces.
- User correction (2026-12-30): selecting a region/date must directly answer why visits were above or below usual, with evidence (festival, event, seasonal draw). Keep four things visibly separate: sourced event timing, computed statistic, inferred possible cause, later GenRank recommendation. A GenRank week never proves an earlier cause. Without a reviewed source, say the reason is unknown; do not guess weather, foliage or holidays. Reviewed events live in `events.json` and are always labelled partial coverage.

- At the start of work in this project and before any pull, check GitHub `origin/main` against local `HEAD` using a read-only remote query such as `git ls-remote --exit-code origin refs/heads/main`. If GitHub has commits to pull, report the remote commit and available change details to the owner and wait for explicit approval before running `git pull`. Approval applies only to the reported remote commit. If the remote advances or the local worktree has changes that could be overwritten, stop and report the new state before proceeding.
