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

Use an isolated test database and synthetic terminal credentials. Never run ballot-submission, reset, or load cases against a live election. Backend WebSocket tests need a test client that supports ASGI WebSockets; frontend behavior belongs in Vitest. Use mocked clocks/timers for heartbeat and retry tests instead of waiting for production intervals.

### Backend unit and WebSocket cases

| ID | Setup and action | Expected result |
|---|---|---|
| WS-01 | Connect with a valid active device token using the `AUTHENTICATE` message. | Connection receives `CONNECTED` with the matching `system_id`; only that system is registered. |
| WS-02 | Connect and send no authentication message before the authentication timeout. | Socket closes with policy code `1008`; no system is registered and no assignment data is sent. |
| WS-03 | Send invalid JSON, a non-object message, or a message without `type: AUTHENTICATE` and a string `device_token`. | Socket closes with `1008`; no system is registered. |
| WS-04 | Authenticate with an unknown/revoked token or an offline terminal. | Socket closes with `1008`; no `CONNECTED` event or assignment data is sent. |
| WS-05 | Open a second valid connection for the same system. | The old socket closes with code `4001`; the new socket is registered and receives events. |
| WS-06 | Send `PONG` after the server heartbeat `PING`. | `last_seen_at` advances; the raw device token is absent from logs. |
| WS-07 | Disconnect a client, then publish an event for its system. | Disconnect cleanup removes the socket; publish completes without failing other connected systems. |
| WS-08 | Publish to system A while systems A and B are connected. | Only system A receives the event; a failed/stale socket is unregistered. |
| WS-09 | Serialize each supported event type. | Payload has the documented `type` and `system_id`; assignment token appears only in `BALLOT_READY`; no selections, votes, or voter details are included. |

### API and transaction cases

| ID | Setup and action | Expected result |
|---|---|---|
| API-01 | Assign an entered voter to a connected terminal and allow the transaction to commit. | Terminal receives one `BALLOT_READY` containing its current assignment token; booth then calls `GET /booth/session` for authoritative ballot data. |
| API-02 | Force assignment to roll back. | No `BALLOT_READY` is published and the terminal remains unchanged. |
| API-03 | Reset an occupied terminal and allow the transaction to commit. | Terminal receives `ASSIGNMENT_INVALIDATED` with reason `SYSTEM_RESET`; booth reloads the session, clears the old ballot/selections, and receives the locked state. |
| API-04 | Force reset to roll back. | No invalidation event is published and persisted assignment state is unchanged. |
| API-05 | Submit a valid ballot and allow the transaction to commit. | Terminal receives `BALLOT_SUBMITTED`; response remains the HTTP `SUBMITTED` receipt; the event contains no ballot or vote data. |
| API-06 | Force ballot submission to roll back. | No `BALLOT_SUBMITTED` is published; no ballot/votes are committed; no success receipt is returned. |
| API-07 | Submit with the previous assignment token after reset or reassignment. | HTTP returns `STALE_ASSIGNMENT`; no ballot or votes are created. |
| API-08 | Submit the same completed request again with the same idempotency key and payload. | Original receipt is returned as idempotent; exactly one ballot exists. |
| API-09 | Reuse an idempotency key for a different payload, then exercise the client retry path. | Server returns `IDEMPOTENCY_KEY_REUSED`; client generates one new key and retries once, without duplicating a ballot. |
| API-10 | Simulate timeout after the server may have committed, then retry. | Retry uses the same idempotency key and resolves to the original receipt or a clear failure; it never creates a second ballot. |

### Frontend and HTTP receipt cases

| ID | Setup and action | Expected result |
|---|---|---|
| FE-01 | Mount the booth with a saved device token. | One WebSocket is opened and sends `AUTHENTICATE`; UI shows connected only after `CONNECTED`. |
| FE-02 | Deliver `BALLOT_READY`. | Booth calls `GET /booth/session`; it renders only the authenticated HTTP response and its current assignment token. |
| FE-03 | Deliver `ASSIGNMENT_INVALIDATED`. | Booth reloads the session; when the server reports locked/no assignment, old voter details and selections are cleared. |
| FE-04 | Change the assignment token in the session response while a ballot is open. | Existing selections are cleared before the new assignment is used. |
| FE-05 | Deliver `BALLOT_SUBMITTED` or an unknown event. | A known event may trigger a session refresh; an unknown event cannot inject ballot data or mark a vote as submitted. |
| FE-06 | Drop the socket repeatedly, then restore the network. | Reconnect delay increases with bounded jitter; after the configured WebSocket attempts, session recovery uses HTTP and reconnects after recovery succeeds. |
| FE-07 | Reject WebSocket creation/authentication or keep the socket unavailable. | Existing polling fallback continues to load authoritative session state; ballot submission still uses HTTP. |
| FE-08 | Change the device token or unmount the booth. | Old socket and retry timers are closed/cleared; no second live connection remains for the old token. |
| FE-09 | Keep a ballot open through several notification/reconnect cycles without changing assignment. | User selections remain intact; a genuinely changed assignment token clears them. |
| FE-10 | Return HTTP 200 with a valid receipt containing `status: SUBMITTED`, a ballot ID, and the expected vote count. | Thank-you screen appears only after the response passes all receipt checks. |
| FE-11 | Return HTML, unreadable/empty JSON, `{}`, a missing ballot ID, wrong status, or a mismatched vote count with HTTP 200. | No thank-you screen; preserve the retry idempotency key and show the unconfirmed/error state. |
| FE-12 | Return a valid duplicate-submission receipt. | Thank-you screen appears from the validated original receipt; no extra ballot is created. |

### Redis and cache cases (run when those phases are implemented)

| ID | Setup and action | Expected result |
|---|---|---|
| REDIS-01 | Run at least two API workers; connect a terminal to worker A, then assign/reset through worker B. | The connected terminal receives the committed event across workers. Unrelated systems receive nothing. |
| REDIS-02 | Stop Redis during assignment/reset and ballot traffic. | Database transactions remain authoritative; HTTP polling recovers booth state; no ballot is accepted or lost because of Redis. |
| CACHE-01 | Load positions/candidates twice for one election, then change a position or candidate. | Configuration cache is reused before invalidation and refreshed after invalidation; current voter, tokens, selections, ballots, and votes are never cached. |
| CACHE-02 | Supply corrupt/expired cache data or make Redis unavailable. | Read falls back to PostgreSQL and ballot submission continues to validate against PostgreSQL. |

### Concurrency and load cases

| ID | Load/action | Expected result |
|---|---|---|
| LOAD-01 | Hold 150 idle authenticated booth sockets, then publish assignment/reset events. | All intended terminals remain connected and receive their own events; record connection success, event latency, memory, CPU, and file descriptors. |
| LOAD-02 | Repeat LOAD-01 with 450 idle sockets. | Same correctness as LOAD-01; no cross-terminal delivery or unbounded resource growth. |
| LOAD-03 | Run 150 simultaneous valid assignments and ballot submissions against isolated test data. | Database constraints and transactions preserve one valid assignment/ballot per voter; record latency and pool wait. |
| LOAD-04 | Repeat LOAD-03 with 450 concurrent operations. | Same correctness; no duplicate ballots, stale-token acceptance, or lost committed events. |
| LOAD-05 | Race assignment attempts for one voter and race reset against submission. | Row locks/state checks allow only a valid outcome; persisted voter, system, assignment token, ballot, and event state agree. |
| LOAD-06 | Saturate the configured DB pool, then release load; restart an API worker with active terminals. | Requests recover or fail explicitly without corrupt state; terminals reconnect and reload from `/booth/session`. |
| LOAD-07 | Interrupt and restore Redis during multi-worker load. | Matches REDIS-02; after recovery, new committed events reach sockets on other workers. |

Before running load cases, record the agreed p95/p99 latency and resource limits. The plan does not set numeric performance targets yet; load-test acceptance must use targets approved for the deployment.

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
