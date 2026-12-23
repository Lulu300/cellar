# Tracking work

Use [Cellar](https://github.com/users/Lulu300/projects/5) for all milestones. The board is private. [Repository issues](https://github.com/Lulu300/cellar/issues) are public. Keep personal information, credentials and real cellar data out of both.

1. Pick an unblocked item in Current work. P1 covers immediate maintenance, P2 covers follow-up work and P3 stays in Later. Backlog shows all milestones. Delivered shows closed issues.
2. Open one [task](https://github.com/Lulu300/cellar/issues/new?template=task.yml) per independently verifiable outcome. Add it to Cellar, set the milestone and priority, and link dependencies. Keep a roadmap ID when one exists. Use `gh project item-add 5 --owner Lulu300 --url ISSUE_URL` for an existing issue.
3. Read the issue with `gh issue view NUMBER --repo Lulu300/cellar`. Move it to In Progress when claimed. Use the roadmap for design decisions and phase constraints.
4. Target `develop`. Put `Refs #NUMBER` in the pull request and give evidence for each acceptance criterion. Follow [Delivery](../README.md#delivery). After integration and successful CI, close the issue with the commit reference and check its board status. The default branch is reserved for releases.

## Dependency audit

Once on the default branch, the read-only workflow checks the released lockfile on the default branch on Mondays at 06:23 UTC. Dispatch it manually on `develop` to check upcoming changes. Read both JSON logs even on green runs for moderate alerts. Reproduce both checks with pinned pnpm using `node scripts/audit.mjs --prod` and `node scripts/audit.mjs`. Investigate high or critical alerts and registry failures immediately. Track lower-severity findings in an issue until a compatible fix satisfies the seven-day rule.

## Maintainer review

The local Orca automation checks for ready owner pull requests against `develop` every five minutes while the Mac and Orca are running. It needs the local GitHub CLI and Claude Code sessions. It stores review history outside the repository. Forks, drafts and release branches are excluded. There is no project API key or privileged pull request workflow.

To qualify for automated integration, use one task commit based on current `develop`, with `Refs #NUMBER` on its own line. Include test evidence. The required CI jobs are `verify`, `components`, `image` and `e2e`. The first two also fail under a [minimum coverage](../README.md#minimum-coverage): a change that lowers a minimum needs a maintainer decision. A fresh read-only reviewer evaluates the ticket and diff. Only low-risk user guides in `docs/guides/`, locale files and component stylesheets can advance automatically. Roadmap work, agent instructions, policy, security, upgrades and all other changes need a maintainer decision. Unresolved discussions, missing checks and stale approvals block integration.

For one small correction on an eligible owner PR, the maintainer authorizes a single additional commit on that same task branch. The local agent verifies the patch in a disposable checkout before pushing. The new commit needs green CI and a fresh independent review. Two independent reviews are the maximum. Any finding in the second review returns the PR to the maintainer. Only a clean reviewed revision can fast-forward `develop`. No release, tag or push to `main` is part of this automation.
