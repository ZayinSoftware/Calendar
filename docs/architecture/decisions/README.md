# Calendar architecture decision records

These record the durable choices behind Calendar itself. Ekklesia's own ADRs remain authoritative for
everything the platform owns, such as manifests, permissions, storage, and browser artifacts, and are
never restated here.

- Filenames use a four-digit sequence followed by a short kebab-case title.
- Status is `Proposed`, `Accepted`, `Superseded`, or `Rejected`.
- Accepted ADRs are immutable except for status and cross-reference corrections.
- A changed decision receives a new ADR that links to and supersedes the old one.

## Index

- [0001: An event is one record, made of parts, single dates, and one draft](0001-events-parts-dates-and-drafts.md) — Accepted; deleting published events superseded by 0003
- [0002: Events keep the church's own clock time, and repeats are worked out when read](0002-church-time-and-repeats.md) — Accepted
- [0003: A published event is cancelled, never deleted](0003-a-published-event-is-cancelled-not-deleted.md) — Accepted
