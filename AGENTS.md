# Project rules
- User decision (2026-12-30): implement with Claude Code, default Claude Opus 5.6 with low effort; use Codex for independent review and verification. Earlier GPT-6.2 Sol low implementation preference is superseded for this project. If the requested model is unavailable, report it rather than silently substituting.
- Start work by reading and applying this project file; update it first when project rules change.
- Keep the existing Chueok Time Machine project separate and unchanged.
- Official historical release data and GenRank weekly AI recommendations are different datasets; label scope, period, and sources. Never fabricate rankings.
- No API key, private files, DPAPI blob or personal machine paths in git. Public publication, deployment, submissions and payments require owner approval.

- Current scope: Travel Temperature 365. Distinguish official estimated visitor counts, observed-edition AI recommendations and unknown/future data. Missing values are never zero. Use only lawful documented data interfaces.
- User correction (2026-12-30): selecting a region/date must directly answer why visits were above or below usual, with evidence (festival, event, seasonal draw). Keep four things visibly separate: sourced event timing, computed statistic, inferred possible cause, later GenRank recommendation. A GenRank week never proves an earlier cause. Without a reviewed source, say the reason is unknown; do not guess weather, foliage or holidays. Reviewed events live in `events.json` and are always labelled partial coverage.
