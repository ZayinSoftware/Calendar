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
  time and repeats work;
- the dates engine, and every route the pages need;
- the month, an event's details, and the Events page;
- the editor, which saves as you type, with publishing, cancelling, and deleting with Undo;
- a run of the real package inside a real Ekklesia, on every pull request.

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

Its Dashboard pages are **Month**, which Calendar opens on, and **Events**. The page address holds no month
yet ([Ekklesia #340](https://github.com/ZayinSoftware/Ekklesia/issues/340)), so the browser tab remembers
the one someone was looking at.

## Routes

They sit under the module's own API path, and speak JSON. `src/shared/api.ts` has the shape of every
request and answer.

| Route | Permission | What it does |
| --- | --- | --- |
| `GET /church` | read | what day it is at the church |
| `GET /occurrences?from=&to=` | read | every date in a range of up to 62 days, or in the month it is now |
| `GET /events?list=&search=&after=` | read | events coming up, or past ones a page at a time |
| `GET /events/:eventId?date=` | read | one event, on one of its dates |
| `GET /drafts`, `POST /drafts` | write | every draft; a new event, with the id its page chose |
| `GET`, `PUT`, or `DELETE /drafts/:eventId` | write | open, save, or discard one draft |
| `POST /drafts/:eventId/restore` | write | undo discarding a draft |
| `POST /events/:eventId/publish` | publish | publish a draft: for this date, this and following, or all |
| `POST /events/:eventId/cancel` | publish | cancel dates, or bring them back |
| `POST /events/:eventId/delete` | publish | delete dates |
| `POST /events/:eventId/restore` | publish | undo the deletion that was the last change |

Whoever changes something says which `revision` or draft `version` they were looking at. If someone else
was faster, the answer is 409 with what is there now, and nothing is changed.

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

CI runs exactly these, from a clean checkout, as two checks: `verify` and `package`. A third,
`integration`, uses the package that `package` built.

PGlite has one connection, so it cannot show what happens when two people save at once.
`tests/two-writers.test.ts` does, on a PostgreSQL server. CI always has one; locally, those tests are
skipped unless you name a server you can create databases on:

```bash
CALENDAR_TEST_POSTGRES=postgres://postgres@127.0.0.1:5432/postgres pnpm test
```

Each run makes its own database there and drops it afterwards.

## Calendar inside Ekklesia

```bash
pnpm package
bash ci/fetch-platform.sh
bash ci/integration.sh        # needs Docker; about 15 minutes
```

This installs the real package into the Ekklesia release `ci/platform.env` names, the oldest one the
manifest admits, and runs that release's own deployment test on it. The test applies the migrations,
opens Calendar in a real browser, restarts the server, recreates its containers, and disables, enables,
removes, and reinstalls Calendar.

That test doesn't look at what a module keeps, so `ci/calendar-in-ekklesia.mjs` does. The first time it
makes a repeating event with the keyboard alone, publishes it, and cancels its first date. After each of
those steps the event must still be there, with the same dates. It also opens Calendar at a phone's size
in dark colours.

## Rules the host enforces

The [module development guide](https://github.com/ZayinSoftware/Ekklesia/blob/main/docs/module-development/README.md)
is the authority, and the template's
[README](https://github.com/ZayinSoftware/Ekklesia-Module-Template#rules-the-host-enforces) lists what a
new module trips over. Ekklesia refuses a package whose files disagree about its id or version;
`tests/identity.test.ts` checks that here. Change the version with `pnpm version:set <version>`.

## What is not here yet

- **A release workflow.** Signage's `Release Signage` workflow is the worked example.

## License

`AGPL-3.0-or-later`, the license of Ekklesia and of official Ekklesia modules. `LICENSE` holds its text,
and the packager copies it into the package.
