# FFHUDDLE development synchronization

Before EVERY new implementation task:
1. Run git status and git fetch origin.
2. Compare origin/main, origin/feat/gemini-visuals and origin/feat/codex-logic; main alone may be stale.
3. Preserve local changes, integrate the newest authorized gameplay/visual updates into feat/codex-logic, then adapt changes.
4. Verify the browser is serving that integrated checkout. Record the base commit in delivery notes.
5. Run npm run check and npm test; commit and push feat/codex-logic. Never push main directly.
6. Keep existing user-requested behavior when resolving conflicts; do not restore retired behavior from an older branch.
