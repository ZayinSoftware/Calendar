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

**Only the starting files are here so far**, made from
[Ekklesia-Module-Template](https://github.com/ZayinSoftware/Ekklesia-Module-Template). The records
page, the About page, the display, the summary card, and the first migration are the template's
example, to be replaced.

## Rules for every change

- **Standalone, always.** No `workspace:` dependency, no path into an Ekklesia checkout, no
  credential in `.npmrc`. `pnpm install --frozen-lockfile && pnpm verify` must pass in a fresh clone.
- **One identity.** The manifest states the module id and version. Tests derive them from it where they
  can, instead of repeating them.
- **The module reads nothing from its surroundings.** No environment variable, no database client,
  no object-storage configuration, no hardcoded Ekklesia URL, no socket of its own. Everything comes
  through the host's context.
- **Migrations are forward-only.** Never edit a shipped migration. The template's example migration is
  replaced, not extended, before the first release. A schema change is a new
  generated migration with its entry in `drizzle/meta/_ekklesia.json`.
- **The UI belongs inside the host.** Pages are declared in the manifest; no tab strip for them, no
  router, no `window.history`. Colours come from the shared design tokens. No browser-native
  dialogs. Normal user-facing text does not hardcode the product name.
- **Every defect fix gets a regression test,** through the path that really runs.
- **Never put a secret, token, private address, or internal hostname** in code, documentation, a
  commit message, or an issue. This repository is readable without an account.

## Working conventions

- One branch per pull request, from an up-to-date `main`. Do not push to `main`, and do not create or
  push a release tag.
- `main` merges only through its merge queue, after the maintainer's approval. Agents do not merge, do
  not add a pull request to the queue, and do not turn on auto-merge.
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
```

A passing unit test is not evidence that a browser or database behaviour works. This repository
has no integration job yet; `README.md` says what to add before relying on one.
