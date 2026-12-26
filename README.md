# Calendar

> [!WARNING]
> **Calendar is a pre-release module for Ekklesia, under active development.** It has no release yet and does nothing useful yet. Do not install it for real use.
>
> **Security issues:** please report them privately; see [SECURITY.md](SECURITY.md). Do not open public issues for vulnerabilities.

A church's calendar: one-time and repeating events, public or internal.

This repository is a standalone, independently versioned [Ekklesia](https://github.com/ZayinSoftware/Ekklesia)
module package.

- Module id: `calendar`
- Package: `@ekklesia/calendar`
- Manifest version: 10, with the Module Database ABI v1 (`database: { abi: 1 }`)

## Status

Calendar is being built one pull request at a time. What is here now:

- the manifest: its permissions, its one setting, and its two Dashboard pages;
- the four tables, in one migration;
- two [decision records](docs/architecture/decisions/README.md): how an event is kept, and how church
  time and repeats work.

The pages are empty, and there are no routes yet.

## What it declares

| Permission | Lets someone |
| --- | --- |
| `calendar.events.read` | see published events, including internal ones |
| `calendar.events.write` | also see drafts, and make, change, and delete them |
| `calendar.events.publish` | also publish events, and change, cancel, or delete published ones |

Each includes the one before.

| Setting | Meaning |
| --- | --- |
| `timezone` | the church's time zone, as an IANA name such as `America/Chicago` |

Its Dashboard pages are **Month**, which Calendar opens on, and **Events**.

## Commands

You need **Node.js** in the range `engines.node` declares (`.node-version` names the version CI uses)
and **pnpm** at the version `packageManager` pins, through Corepack.

```bash
pnpm install --frozen-lockfile
pnpm lint        # Biome, with this repository's biome.json
pnpm typecheck   # the server, browser, and browser-test projects
pnpm test        # Vitest, with a real PostgreSQL inside the test process (PGlite); no Docker
pnpm build       # tsc, then the module UI build of every declared artifact
pnpm validate    # after build: the built module and its migrations, as Ekklesia reads them
pnpm verify      # all five, in that order
pnpm package     # after a commit: the Module Package and its checksum, in build/module-package/
```

CI runs exactly these, from a clean checkout, as two checks: `verify` and `package`.

## Rules the host enforces

The [module development guide](https://github.com/ZayinSoftware/Ekklesia/blob/main/docs/module-development/README.md)
is the authority, and the template's
[README](https://github.com/ZayinSoftware/Ekklesia-Module-Template#rules-the-host-enforces) lists what a
new module trips over. Ekklesia refuses a package whose files disagree about its id or version;
`tests/identity.test.ts` checks that here. Change the version with `pnpm version:set <version>`.

## What is not here yet

- **An integration job.** The tests run the migration and its constraints in PostgreSQL, but nothing
  here yet runs Calendar inside Ekklesia, in a browser, or with two people saving at once. Signage's
  `ci/integration.sh` is the worked example.
- **A release workflow.** Signage's `Release Signage` workflow is the worked example.

## License

`AGPL-3.0-or-later`, the license of Ekklesia and of official Ekklesia modules. `LICENSE` holds its text,
and the packager copies it into the package.
