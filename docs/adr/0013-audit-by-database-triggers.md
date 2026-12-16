# 0013. The audit trail is written by database triggers; four-eyes reads it

- **Status:** Accepted
- **Date:** 2026-12-16

## Context

Operators need to know who changed what, and nobody may approve or release a version they changed
themselves. An audit trail written by application code misses changes made any other way.

## Decision

Row triggers on every catalogue table write `audit_event` in the same transaction, with the acting person
or system taken from the request's connection settings. The table is append-only. The four-eyes rule asks
the audit log (`changed_version_content`) whether the approver changed the version's content.

## Consequences

- Every writer is audited, including scripts (recorded as SYSTEM).
- Requests must carry the actor on their connection, another reason for session connections (0014).
- API keys have no personal identity, so four-eyes applies to signed-in people.
