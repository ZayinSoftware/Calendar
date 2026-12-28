# CLAUDE.md

Guidance for Claude Code and other coding agents working in this repository. It points at
authoritative sources rather than restating them, because restated details drift. Read the source,
the tests, `package.json`, and the CI workflow before relying on anything here.

## What this repository is

Calendar is a first-party Ekklesia **module** in its own repository. It is not part of the Ekklesia
platform repository and vendors none of it. It builds against the published `@ekklesia/*`
module-development packages, ships as one Ekklesia Module Package, and reaches PostgreSQL only through
the Module Database ABI v1 executor the host hands it.

The contracts themselves are Ekklesia's: its module development guide and ADRs are authoritative, and
this repository must follow them, not restate them differently. Product direction is Ekklesia's too, in
its [`docs/product/`](https://github.com/ZayinSoftware/Ekklesia/tree/main/docs/product): read it there
and do not copy it here.

`README.md` says what is built so far. `docs/architecture/decisions/` holds Calendar's own ADRs: read
them before changing how events, dates, repeats, or drafts work. Accepted ADRs are immutable except for
status and cross-reference corrections; a changed decision gets a new ADR that supersedes the old one.

## Rules for every change

- **Standalone, always.** No `workspace:` dependency, no path into an Ekklesia checkout, no
  credential in `.npmrc`. `pnpm install --frozen-lockfile && pnpm verify` must pass in a fresh clone.
- **One identity.** The manifest states the module id and version. Tests derive them from it where they
  can, instead of repeating them.
- **The module reads nothing from its surroundings.** No environment variable, no database client,
  no object-storage configuration, no hardcoded Ekklesia URL, no socket of its own. Everything comes
  through the host's context.
- **Migrations are forward-only.** Never edit a migration that is on `main`. A schema change is a new
  generated migration with its entry in `drizzle/meta/_ekklesia.json`.
- **Event times have no offset.** An event keeps the church's own date and clock time (ADR 0002). Never
  store one as an exact moment, and never read the server's or the browser's time zone for one.
- **Drafts stay behind Write.** A route that someone with only Read can call never returns a draft, or
  says that one exists (ADR 0001).
- **A published event is cancelled, never deleted,** and neither is one of its dates (ADR 0003). Only
  drafts can be deleted.
- **The UI belongs inside the host.** Pages are declared in the manifest; no tab strip for them, no
  router, no `window.history`. Colours come from the shared design tokens. No browser-native
  dialogs. Normal user-facing text does not hardcode the product name.
- **Every defect fix gets a regression test,** through the path that really runs.
- **Never put a secret, token, private address, or internal hostname** in code, documentation, a
  commit message, or an issue. This repository is readable without an account.

## Working conventions

- One branch per pull request, from an up-to-date `main`. Do not push to `main`, do not create or push a
  release tag, and do not start the `Release module` workflow: a listed maintainer does.
- `main` states `0.0.0-development` in every version file. Never write a released version there, and never
  edit `.github/workflows/release.yml` or `ci/fetch-platform.sh` on its own: they are Ekklesia's files
  (`README.md`, "Releasing").
- `main` merges only through its merge queue, and only the maintainer approves. An agent adds a pull
  request to the queue, through the automation account only, when all of this holds:
  - the ruleset of `main` requires the merge queue, and that rule is active;
  - the maintainer approved the latest commit, and every required check passed on that commit;
  - the maintainer has not asked to hold it: no `hold` label, and no such request in the pull request or
    the project;
  - the overlap review below found nothing unresolved;
  - its base is `main`, and every pull request it depends on has merged;
  - the independent reviewer has no "Changes requested" review outstanding on that commit, unless the
    maintainer has answered it. The author's own reply does not count.

  Where the maintainer has set an order, queue in that order. GitHub does the merge: an agent never
  merges, never bypasses a rule, and never moves a pull request to the front of the queue. The
  independent reviewer's account stays read-only and queues nothing.
- Independent tasks may run at the same time; dependencies decide the order. Work each pull request in
  its own Git worktree and branch, and coordinate changes to shared files, migrations, and CI
  workflows with any other branch that makes them.
- Before a pull request enters the queue, fetch `main` and review its overlaps with everything merged
  since the branch last took `main`, and with every pull request ahead of it in the queue. Where they
  overlap, wait for the other to merge, bring `main` into the branch, and resolve and review them.
  Otherwise leave the branch as it is: the queue tests it on the current `main`, and a push would cancel
  the maintainer's approval.
- The module is developed, versioned, and released on its own, against published Ekklesia packages only.
- A change that needs a platform contract change is two pull requests: Ekklesia first, then here.
  Do not copy platform logic in to avoid that.
- Something wrong that is outside the task gets an issue in the repository it belongs to, with the
  evidence and how to reproduce it. Search for an existing issue first.

## Verification

`package.json` and `.github/workflows/ci.yml` are the source of truth. From a clean checkout:

```bash
pnpm install --frozen-lockfile
pnpm verify
pnpm package                # needs a commit; writes build/module-package/
bash ci/fetch-platform.sh && bash ci/integration.sh     # needs Docker and the package
```

`tests/support/database.ts` gives a test a real, empty PostgreSQL with this module's migrations: inside
the test process (PGlite, one transaction at a time), or on a server for tests that need two people at
once. Whatever changes a schedule or a draft is also tested in `tests/two-writers.test.ts`, which runs
only where `CALENDAR_TEST_POSTGRES` names a server, as CI does: run it there before relying on a change
to locking. `src/server/changes.ts` is checked against a plain list of dates with random changes; extend
that check with any new kind of change. A passing unit test is not evidence that a browser behaviour
works. `ci/calendar-in-ekklesia.mjs` runs in a real browser inside a real Ekklesia: add to it what only
that can show, and keep it short, because it runs five times.
