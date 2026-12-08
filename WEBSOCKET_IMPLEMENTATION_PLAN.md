# WebSocket Implementation Plan

## Purpose

Add real-time assignment and terminal-status notifications for voting booths without changing the existing ballot validation, idempotency, assignment-token, or database transaction rules.

WebSockets should notify a terminal that its assignment changed. The existing HTTP endpoint remains responsible for loading the ballot, and `POST /booth/ballot` remains responsible for the final vote transaction.

## Current implementation verified

### Backend

- `backend/app/main.py` registers HTTP routers only. No WebSocket route is currently registered.
- `backend/app/routers/booth.py` exposes `GET /booth/session` and `POST /booth/ballot`.
- `GET /booth/session` authenticates the device bearer token, updates `voting_systems.last_seen_at`, loads the current voter, then loads all positions and active candidates.
- The ballot setup currently performs one positions query plus one candidates query per position. With seven positions, this is approximately eight configuration queries per ballot poll.
- `backend/app/routers/monitor.py` assigns voters through `POST /monitor/assign` and resets systems through `POST /monitor/systems/{system_id}/reset`.
- Assignment tokens already exist in `voting_systems.assignment_token`.
- Assignment tokens are generated with `secrets.token_urlsafe(32)` during assignment, cleared on reset, and cleared after successful ballot submission.
- `POST /booth/ballot` validates the device token, assignment token, election, voter, positions, candidates, idempotency key, and database uniqueness before committing the ballot and votes together.
- `backend/app/db/connection.py` uses an async SQLAlchemy engine, but the pool is not explicitly tuned for large deployments.
- Redis is not currently configured or used.

### Frontend

- `frontend/src/features/booth/BoothHome.jsx` currently polls `boothApi.getSession()` approximately every five seconds with jitter.
- Polling continues while a ballot is displayed so reset or reassignment can clear stale selections.
- The frontend clears the ballot when the assignment token changes or the backend returns a locked state.
- `frontend/src/api/boothApi.js` loads the complete ballot through HTTP.
- Ballot submission remains HTTP and validates the server receipt before showing the thank-you screen.
- `frontend/src/features/monitor/MonitorHome.jsx` uses HTTP mutations for assignment and reset.

## Required architecture

```text
Monitor assignment/reset
        |
        v
PostgreSQL transaction
        |
        +--> Redis event channel (optional for multiple API workers)
                         |
                         v
                 WebSocket connection
                         |
                         v
                    Booth browser
                         |
                         +--> GET /booth/session for full ballot
                         +--> POST /booth/ballot for final submission
```

PostgreSQL remains authoritative. Redis and WebSockets must never decide whether a vote is valid.

## Planned changes

### Phase 1: Shared event model

Add a small internal event service with events such as:

```json
{
  "type": "BALLOT_READY",
  "system_id": 3,
  "assignment_token": "opaque-token"
}
```

```json
{
  "type": "ASSIGNMENT_INVALIDATED",
  "system_id": 3,
  "reason": "SYSTEM_RESET"
}
```

Publish events only after the related PostgreSQL transaction commits successfully.

### Phase 2: WebSocket endpoint

Add:

```text
WS /booth/ws
```

Authentication must use the existing voting-system bearer token. On connection:

- Validate the device token.
- Confirm the system is active.
- Associate the socket with `system_id`.
- Reject disabled or invalid systems.
- Do not log the raw token.

The connection should support ping/pong heartbeats and close cleanly when the device is disabled or the election ends.

### Phase 3: Monitor event publishing

After successful `POST /monitor/assign`, publish `BALLOT_READY`.

After successful reset, publish `ASSIGNMENT_INVALIDATED`.

After successful ballot submission, publish a terminal reset/waiting event if required by the UI.

Do not publish events before commit. If the transaction rolls back, no event should be delivered.

### Phase 4: Booth frontend integration

The booth should:

- Open one WebSocket connection per terminal.
- Fetch the full ballot using `GET /booth/session` after `BALLOT_READY`.
- Clear selections on `ASSIGNMENT_INVALIDATED`.
- Compare assignment tokens before accepting a new ballot.
- Reconnect with exponential backoff and jitter.
- Fall back to the existing polling flow if WebSocket connection fails.
- Keep the existing HTTP ballot submission flow.

The WebSocket must not carry voter selections or final vote data.

### Phase 5: Optional Redis support

Redis is needed when multiple API workers can receive requests independently. Use a channel or stream such as:

```text
booth-events
```

The event payload should contain only terminal identity and state-change information. It should not contain selections, ballots, or sensitive voter data unless specifically required by the existing authorization model.

If Redis is unavailable:

- Assignment and ballot database transactions must continue safely.
- The booth must fall back to polling.
- No ballot should be lost or accepted based only on a Redis event.

### Phase 6: Ballot configuration caching

This is separate from WebSocket delivery. Positions and active candidates may be cached by `election_id`, preferably in Redis for multiple workers.

Invalidate the cache when:

- A position is created or edited.
- A candidate is added.
- A candidate is activated or disabled.
- Election configuration changes.

The cache must not contain the current voter, assignment token, selections, idempotency key, ballots, or votes. Final submission must continue to query and validate authoritative PostgreSQL data.

### Phase 7: Database and deployment tuning

Before production load testing:

- Configure the async PostgreSQL pool explicitly.
- Use a controlled pool size rather than one database connection per booth.
- Consider PgBouncer for larger deployments.
- Confirm indexes for device token, voter assignment, candidates by position/status, ballots by election/voter, and idempotency keys.
- Configure API worker count and WebSocket file-descriptor limits.
- Add metrics for WebSocket connections, reconnects, database pool wait time, ballot latency, conflicts, and failed receipts.

## Edge-case behavior

| Situation | Required behavior |
|---|---|
| Invalid device token | Reject WebSocket; do not expose assignment data |
| Disabled terminal | Close connection and return locked state |
| No voter assigned | Send waiting/locked state |
| Voter assigned | Send `BALLOT_READY`; booth fetches full ballot |
| Terminal reset | Send invalidation; frontend clears selections |
| Reassignment | New token; old token cannot submit |
| Old ballot submits after reset | Return `STALE_ASSIGNMENT`; create no ballot |
| WebSocket disconnect | Reconnect with backoff; use polling fallback |
| Backend restart | Reconnect and reload state from `/booth/session` |
| Redis outage | Continue database flow and polling fallback |
| Election closes | Stop new ballot loading; invalidate active terminals |
| Submission timeout | Reuse the same idempotency key |
| Key used by another request | Generate a new key and retry once |
| Invalid ballot receipt | Do not show thank-you; retain retry key |
| Duplicate submission | Return the original idempotent receipt |
| Two assignments for one voter | Database locks and voter state reject one request |
| Two resets at once | Row lock allows only one valid reset |
| Simultaneous submissions | Queue through the DB pool and preserve transaction isolation |

## Test plan

### Unit tests

- Device token authentication.
- WebSocket event serialization.
- Assignment and reset event creation.
- Assignment-token mismatch handling.
- Reconnect backoff calculation.
- Cache key and invalidation behavior.

### API tests

- Valid WebSocket connection.
- Invalid or disabled device.
- Assignment event after commit.
- No event after rollback.
- Reset invalidation.
- Old assignment token returns `STALE_ASSIGNMENT`.
- Valid ballot still returns `SUBMITTED`.
- Timeout reuses idempotency key.
- `IDEMPOTENCY_KEY_REUSED` creates one new key and retries once.
- Invalid receipt does not show success.
- Duplicate submission returns the original receipt.

### Frontend tests

- WebSocket connects on booth startup.
- `BALLOT_READY` loads the ballot.
- Reset clears selections immediately.
- Token change clears old selections.
- WebSocket reconnects after network loss.
- Polling fallback works when WebSocket fails.
- Long voting session preserves selections.
- Thank-you screen appears only for a valid receipt.

### Concurrency tests

- 150 idle WebSocket connections.
- 450 idle WebSocket connections.
- 150 simultaneous assignments.
- 450 simultaneous assignments.
- 150 simultaneous ballot submissions.
- 450 simultaneous ballot submissions.
- Simultaneous reset and ballot submission.
- Simultaneous assignment attempts for the same voter.
- Database pool exhaustion and recovery.
- Redis outage and recovery.
- API worker restart with active terminals.

### Acceptance criteria

The implementation is ready only when:

- No stale assignment can submit a ballot.
- No duplicate ballot is created.
- Timeout retries preserve idempotency.
- Invalid receipts never show the thank-you screen.
- WebSocket failure safely falls back to polling.
- Reset and reassignment clear the old booth screen.
- PostgreSQL remains the final authority for every ballot.
- 150- and 450-terminal load tests pass within the agreed response-time target.

## Files expected to change during implementation

Backend:

- `backend/app/main.py`
- `backend/app/routers/booth.py`
- `backend/app/routers/monitor.py`
- New WebSocket/event service module.
- Possibly `backend/app/db/connection.py` for pool settings.
- Possibly `backend/app/settings.py` and `.env.example` for Redis/WebSocket settings.

Frontend:

- `frontend/src/features/booth/BoothHome.jsx`
- `frontend/src/api/boothApi.js`
- New WebSocket client module under `frontend/src/api`.

Infrastructure:

- Redis configuration if multiple API workers are deployed.
- Reverse proxy WebSocket upgrade configuration.
- Load-test scripts and monitoring configuration.

## Implementation status

Implemented in the current working tree:

- `/booth/ws` device-token WebSocket authentication.
- One active WebSocket connection per terminal.
- Heartbeats and disconnect cleanup.
- Assignment, reset, and ballot-submitted event notifications.
- Frontend reconnect with exponential backoff and jitter.
- Polling fallback when WebSocket is unavailable.
- Existing HTTP ballot submission remains authoritative.

Not yet implemented or production-validated:

- Shared Redis event delivery for multiple API worker processes.
- Redis-backed ballot-configuration caching.
- 150/450-terminal load testing.
- Reverse-proxy WebSocket upgrade configuration.

The current implementation is safe for a single API process because events use an in-process connection registry. Multi-worker deployment requires the Redis phase before relying on WebSocket events across workers; polling fallback remains necessary until that phase is complete.
