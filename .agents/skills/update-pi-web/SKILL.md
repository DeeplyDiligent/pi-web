---
name: update-pi-web
description: Use to update Pi and this Pi Web fork from upstream, reload the local deployment, push to the fork, verify its build, and remove local update backups. Also use for read-only update audits and explicitly requested reloads.
---

# Update Pi Web Safely

Read the checkout's `AGENTS.md` first. The Linux checkout is `/home/deep/dev/pi-web`. Port 30141 is for development; rediscover the production listener and service each time. Read [the Windows reference](references/windows-work-laptop.md) only when operating on that actual machine.

## Default workflow: `/skill:update-pi-web`

> update pi to latest from the upstream. you should update locally, reload, then push to fork, then make sure that builds, then delete all relevant backups from local

Running `/skill:update-pi-web` with no arguments on this Linux deployment requests the full sequence below, without separate confirmation at each step. An explicit narrower request (such as `audit` or `reload only`) limits the scope. Merely reading the skill does not start the workflow.

1. **Update locally.** Verify the upstream and fork URLs and default branches. Fetch the latest upstream default-branch commit and check the latest Pi CLI version through the configured registry. Report the versions, commit, and plan before applying. Merge upstream into the fork in a private worktree without rewriting history. Preserve the fork's customizations and unrelated local work. Use the selected lockfile and keep all Pi SDK packages pinned as specified in `AGENTS.md`. Stage the new CLI and the exact merged Pi Web commit. Run tests, lint, TypeScript, and a production build in a separate private release directory. Keep the current deployment and CLI available for rollback.
2. **Reload locally.** Announce the brief interruption. Use an independent supervisor to wait for active turns, subagents and pending input to clear, then switch the local CLI and reload the verified Pi Web service. Confirm the new CLI version, fresh service PID, exact served bundle, local/public health and signed-cookie authentication. Roll back and stop if local verification fails. A queued restart is not a completed reload.
3. **Push to the fork.** Once local verification passes, update the local checkout to the exact tested commit and push it to the verified fork's default branch. Never push to upstream, force-push, or include unrelated changes. Confirm the fork's branch points to the pushed SHA. If unrelated changes prevent a safe local update, stop and report rather than overwrite them.
4. **Verify the fork builds.** Use GitHub Actions to check the run triggered by that exact SHA on the fork. Verify the actual production build job and any configured release-package build. A green demo-only workflow or a local build alone does not count. If the run is missing, still running, skipped, failed or times out, report that status and keep the backups.
5. **Delete local update backups.** After the fork build passes, recheck the live deployment and Git state. Confirm no process, launcher or active worktree uses the old paths. Delete the specific superseded release, update rollback copies (including the old CLI package), and temporary update staging artifacts. Never delete the active release, unrelated backups, session data or settings. Verify the old paths are gone and report the deployed versions, commit, build link and any retained paths.

If the reload disconnects this session, have the supervisor record each step and arrange a post-restart report. Check the record, service and exact fork run before claiming success. Do not rerun a completed step merely to report it.

## Audit before apply

A request to check versions is not permission to install dependencies, rewrite Git history, push, build, restart, or expose a service. Present the proposed version/commit, local-change reconciliation, tests, registry constraints, interruption, backup, and rollback first.

1. Check for an existing listener: `lsof -nP -iTCP:30141 -sTCP:LISTEN`. Identify its exact PID, cwd, owning unit/launcher, and whether it runs `next dev` or production. Reuse a healthy instance; do not start a second dev process on another port against the same `.next/dev/lock`.
2. Record `git status --short`, HEAD, branch, and upstream/remotes (redact embedded credentials). Never assume a remote named `origin` is upstream. Identify staged/unstaged/untracked local modifications and do not overwrite them.
3. Read `package.json`, the lockfile, installed Node/npm versions, and `npm config get registry`. Inspect registry configuration without printing auth tokens or whole `.npmrc` files.
4. Check application/package versions with read-only metadata and approved Git fetches; neither a fetched ref nor an outdated list is permission to update.
5. Apply package-age restrictions only when required by the actual configured registry/policy. A commit age alone does not establish dependency publication ages or availability. Do not bypass corporate registries or globally weaken npm policy.
6. Baseline direct HTTP/API behavior, bounded logs, and active runs. Discover the real public hostname and existing auth/tunnel configuration without exposing secrets; never borrow a laptop hostname.

## Preserve and reconcile

Once the requested scope authorizes an update, create a private timestamped backup outside the repository/build tree. Save old HEAD, branch, status, tracked binary diff, staged diff, and reviewed important untracked source. Preserve deployment metadata and necessary secret files privately without printing them. Verify backup readability; a patch alone does not save untracked files.

Prefer an isolated worktree/branch to evaluate the selected release and reconcile local modifications. Do not auto-commit all user work, run `git reset --hard`/`git clean`, blindly pop a stash, rebase `main`, or force-push. Only the full workflow above or an explicit push request authorizes pushing to the fork. A reload-only request does not authorize a push. History rewriting or other publication is outside this workflow.

Install only through the selected checkout's existing lockfile/manager and configured registry after reviewing relevant lifecycle scripts. Use `npm ci` when consistent with project requirements; do not opportunistically regenerate the lockfile or perform major upgrades. Do not run `npm link` merely to host this checkout.

## Development mode: no production build

**Never run `next build` or `npm run build` in this active development checkout.** They can pollute `.next` and break the dev server. Do not use a webpack dev fallback. For source verification use the project-approved focused tests, `node_modules/.bin/tsc --noEmit`, and `npm run lint`, reporting pre-existing failures separately.

For a browser-only module-factory/HMR overlay:

1. Ask the user to reload, or use the browser's explicit reload action only if the user opted into live browser interaction.
2. Recheck a fresh page, direct HTTP/API response, and current server logs.
3. Restart only if fresh-page/server-side checks corroborate a failure.
4. With approved interruption, gracefully stop only the exact dev process. Move `.next` to a unique `mktemp -d` backup; do not delete it blindly.
5. Restart with the standard `npm run dev` via the verified supervisor/launcher. Confirm there is only one listener and no competing lock holder.

A healthy dev server does not need a restart merely because skill files changed. Next may generate an `AGENTS.md` block at startup; inspect status and exclude unrelated generated changes from any later commit.

## Production deployment

For the full workflow or an explicitly selected production deployment, build in a **separate release/worktree directory** with its own dependencies and build output, after reading that checkout's instructions. Inspect the actual package scripts; do not hardcode a bundler from another version. Run the permitted production build there, not in `/home/deep/dev/pi-web` while it serves development.

Preserve the current release and service definition for rollback. Use the existing verified user service/launcher and loopback binding; do not create a second production/dev listener or a new tunnel automatically. Configure only the actual approved public hostname and retain its auth boundary.

## Restart and verify

A restart of the service hosting this agent can kill the turn and its children, **cutting off and losing the final assistant message** if triggered too early. Finish unrelated work, save exact pending actions/post-reconnect checks, and warn immediately before interruption. Use an independent supervisor/operator (e.g., `systemd-run --user`) — never assume a child shell outlives a service restart, and **never use a short fixed `sleep` (such as 4–8 seconds)** that fires while the model is still streaming or committing its final reply.

Instead, have the independent supervisor **wait until active turns have actually finished and flushed to disk** before restarting `pi-web.service`:
- Poll until no active session is running (or until the active session JSONL stops modifying and stays idle for several consecutive seconds after the final assistant message is written), plus a brief settle grace period.
- When checking the active session JSONL for the final assistant message (`"stopReason":"stop"`), inspect the **last `"type":"message"` entry** rather than `tail -n 1` of the file: Pi often appends trailing metadata entries (such as `session_info` from auto-naming or `usage`) right after the assistant reply, which makes a naive last-line check hang.
- Only then switch the launcher and run `systemctl --user restart pi-web.service`.

After the approved restart/switch, verify:

- exact unit/launcher, PID and fresh start time, single intended listener;
- correct mode and selected commit/release, with local customizations preserved;
- direct root and bounded API health, expected auth behavior, and actual public route;
- recent logs without new startup, dependency, or restart-loop failures;
- relevant session UI/streaming functionality when affected, using an authorized bounded test;
- `git status --short`, remaining unrelated changes, and readable rollback artifacts before any cleanup.

Report actual checks and any unverified capability. Do not claim completion from a process launch, package install, or build alone. Do not perform an update/restart as a side effect of reading this skill.
