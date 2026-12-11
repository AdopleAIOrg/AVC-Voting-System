"""Voting terminal session and ballot submission endpoints."""

import hashlib
import json
import logging
import secrets
import asyncio
from datetime import datetime, timezone
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, WebSocket, WebSocketDisconnect, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.exc import IntegrityError

from app.db.connection import SessionFactory, get_db_session
from app.db.models import (
    AuditLogRecord,
    BallotRecord,
    CandidateRecord,
    ElectionRecord,
    IdempotencyKeyRecord,
    PositionRecord,
    SystemStatus,
    VoteRecord,
    VoterRecord,
    VoterStatus,
    VotingSystemRecord,
)
from app.services.booth_events import ballot_submitted_event
from app.services.booth_events import register as register_booth_socket
from app.services.booth_events import unregister as unregister_booth_socket
from app.services.booth_events import publish as publish_booth_event
from app.services.monitor_events import publish as publish_monitor_event
from app.services.ballot_cache import get_ballot_config, set_ballot_config


router = APIRouter(prefix="/booth", tags=["voting terminal"])
BALLOT_ENDPOINT = "POST:/booth/ballot"
logger = logging.getLogger("uvicorn.error")


class PositionSelection(BaseModel):
    model_config = ConfigDict(extra="forbid")

    position_id: int = Field(gt=0)
    candidate_ids: list[int] = Field(min_length=1, max_length=5)


class BallotSubmission(BaseModel):
    model_config = ConfigDict(extra="forbid")

    idempotency_key: UUID
    assignment_token: str = Field(min_length=32, max_length=200)
    selections: list[PositionSelection] = Field(min_length=1, max_length=32767)


def _ballot_request_hash(
    *,
    election_id: int,
    voter_id: int,
    system_id: int,
    payload: BallotSubmission,
    include_assignment_token: bool = True,
) -> str:
    """Hash the identity and canonical ballot payload for idempotency checks."""
    canonical = {
        "election_id": election_id,
        "voter_id": voter_id,
        "system_id": system_id,
        "selections": [
            {
                "position_id": selection.position_id,
                "candidate_ids": sorted(selection.candidate_ids),
            }
            for selection in sorted(payload.selections, key=lambda item: item.position_id)
        ],
    }
    if include_assignment_token:
        canonical["assignment_token"] = payload.assignment_token
    encoded = json.dumps(canonical, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


async def _system_from_token(
    authorization: str | None,
    session: AsyncSession,
    *,
    lock: bool = False,
) -> VotingSystemRecord:
    scheme, _, raw_token = (authorization or "").partition(" ")
    if scheme.lower() != "bearer" or not raw_token.strip():
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"code": "DEVICE_TOKEN_REQUIRED", "message": "Voting system token is required"},
            headers={"WWW-Authenticate": "Bearer"},
        )
    return await _system_from_raw_token(raw_token.strip(), session, lock=lock)


async def _system_from_raw_token(
    raw_token: str,
    session: AsyncSession,
    *,
    lock: bool = False,
) -> VotingSystemRecord:
    token_hash = hashlib.sha256(raw_token.encode("utf-8")).hexdigest()
    query = select(VotingSystemRecord).where(VotingSystemRecord.token_hash == token_hash)
    if lock:
        query = query.with_for_update()
    system = await session.scalar(query)
    if system is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"code": "INVALID_DEVICE_TOKEN", "message": "Voting system token is invalid"},
            headers={"WWW-Authenticate": "Bearer"},
        )
    if not system.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"code": "DEVICE_DISABLED", "message": "This voting system is disabled"},
        )
    return system


@router.websocket("/ws")
async def booth_websocket(websocket: WebSocket) -> None:
    """Notify a terminal about assignment changes; HTTP remains authoritative."""
    connection_id = secrets.token_hex(6)
    client = websocket.client
    client_identity = f"{client.host}:{client.port}" if client else "unknown"
    await websocket.accept()
    system_id: int | None = None
    system: VotingSystemRecord | None = None
    system_name: str | None = None
    session: AsyncSession | None = None
    heartbeat_task: asyncio.Task[None] | None = None
    try:
        try:
            auth_message = await asyncio.wait_for(websocket.receive_json(), timeout=10)
        except (asyncio.TimeoutError, ValueError, TypeError):
            logger.warning(
                "Booth WebSocket authentication rejected: connection_id=%s reason=authentication_timeout_or_invalid_json client=%s",
                connection_id,
                client_identity,
            )
            await websocket.close(code=1008, reason="Authentication required")
            return
        if (
            not isinstance(auth_message, dict)
            or auth_message.get("type") != "AUTHENTICATE"
            or not isinstance(auth_message.get("device_token"), str)
        ):
            logger.warning(
                "Booth WebSocket authentication rejected: connection_id=%s reason=invalid_authentication_message client=%s",
                connection_id,
                client_identity,
            )
            await websocket.close(code=1008, reason="Invalid authentication message")
            return

        session = SessionFactory()
        try:
            system = await _system_from_raw_token(auth_message["device_token"].strip(), session)
        except HTTPException as exc:
            logger.warning(
                "Booth WebSocket authentication rejected: connection_id=%s reason=device_authentication_failed http_status=%s client=%s",
                connection_id,
                exc.status_code,
                client_identity,
            )
            await websocket.close(code=1008, reason="Invalid device token")
            return
        if system.status == SystemStatus.OFFLINE:
            logger.warning(
                "Booth WebSocket authentication rejected: connection_id=%s system_id=%s system_no=%s reason=system_offline client=%s",
                connection_id,
                system.id,
                system.system_no,
                client_identity,
            )
            await websocket.close(code=1008, reason="Voting system is offline")
            return
        system_id = system.id
        system_name = system.name or f"SYSTEM-{system.system_no}"
        logger.info(
            "Booth WebSocket authenticated: system_name=%s booth_id=%s",
            system_name,
            system.monitor_desk_id,
        )
        await register_booth_socket(system_id, websocket)
        await websocket.send_json({"type": "CONNECTED", "system_id": system_id})

        async def heartbeat() -> None:
            try:
                while True:
                    await asyncio.sleep(25)
                    await websocket.send_json({"type": "PING"})
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.info("Booth WebSocket heartbeat ended for system %s", system_id)

        heartbeat_task = asyncio.create_task(heartbeat())
        while True:
            message = await asyncio.wait_for(websocket.receive_json(), timeout=60)
            if message.get("type") == "PONG":
                system.last_seen_at = datetime.now(timezone.utc)
                await session.commit()
    except (WebSocketDisconnect, asyncio.TimeoutError):
        return
    except Exception:
        logger.exception("Booth WebSocket failed")
        try:
            await websocket.close(code=1011, reason="Internal server error")
        except Exception:
            pass
    finally:
        if heartbeat_task is not None:
            heartbeat_task.cancel()
            await asyncio.gather(heartbeat_task, return_exceptions=True)
        if system_id is not None:
            await unregister_booth_socket(system_id, websocket)
        if session is not None:
            await session.close()


async def _ballot_setup(
    session: AsyncSession,
    election: ElectionRecord,
) -> list[dict[str, object]]:
    cached = await get_ballot_config(election.id)
    if cached is not None:
        return cached

    positions = list(await session.scalars(
        select(PositionRecord)
        .where(PositionRecord.election_id == election.id)
        .order_by(PositionRecord.display_order, PositionRecord.id)
    ))
    if len(positions) != election.position_count or sum(position.max_choices for position in positions) != election.ballot_total:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "BALLOT_CONFIGURATION_INVALID",
                "message": (
                    f"This election must have {election.position_count} positions and "
                    "position vote limits totaling the election ballot total"
                ),
            },
        )

    result: list[dict[str, object]] = []
    for position in positions:
        candidates = list(await session.scalars(
            select(CandidateRecord)
            .where(
                CandidateRecord.position_id == position.id,
                CandidateRecord.is_active.is_(True),
            )
            .order_by(func.lower(CandidateRecord.name_ta), func.lower(CandidateRecord.name_en), CandidateRecord.id)
        ))
        if len(candidates) < position.max_choices:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail={
                    "code": "POSITION_CANDIDATES_INSUFFICIENT",
                    "message": f"Position {position.name_en} does not have enough active candidates",
                },
            )
        result.append({
            "id": position.id,
            "name_ta": position.name_ta,
            "name_en": position.name_en,
            "min_choices": position.min_choices,
            "max_choices": position.max_choices,
            "candidates": [
                {
                    "id": candidate.id,
                    "name_ta": candidate.name_ta,
                    "name_en": candidate.name_en,
                    "photo_url": candidate.photo_url,
                }
                for candidate in candidates
            ],
        })
    await set_ballot_config(election.id, result)
    return result


@router.get("/session")
async def get_terminal_session(
    authorization: str | None = Header(default=None),
    session: AsyncSession = Depends(get_db_session),
) -> dict[str, object]:
    """Poll a registered terminal and return the assigned voter's ballot when ready."""
    system = await _system_from_token(authorization, session)
    system.last_seen_at = datetime.now(timezone.utc)
    if system.status == SystemStatus.OFFLINE:
        await session.commit()
        return {"state": "LOCKED", "reason": "SYSTEM_OFFLINE"}
    if system.current_voter_id is None or system.status != SystemStatus.OCCUPIED:
        await session.commit()
        return {"state": "LOCKED"}

    election = await session.get(ElectionRecord, system.election_id)
    voter = await session.get(VoterRecord, system.current_voter_id)
    if election is None or election.status != "OPEN":
        await session.commit()
        return {"state": "LOCKED", "reason": "ELECTION_NOT_OPEN"}
    if voter is None or voter.election_id != election.id or voter.status != VoterStatus.BOOTH_ASSIGNED:
        await session.commit()
        return {"state": "LOCKED", "reason": "VOTER_NOT_ASSIGNED"}

    # Backfill the token for an occupied assignment created before this
    # protection was added.  It is still invalidated by reset/submission.
    if not system.assignment_token:
        system.assignment_token = secrets.token_urlsafe(32)

    positions = await _ballot_setup(session, election)
    await session.commit()
    return {
        "state": "BALLOT",
        "assignment_token": system.assignment_token,
        "election": {"id": election.id, "name": election.name, "ballot_total": election.ballot_total},
        "voter": {
            "id": voter.id,
            "serial_no": voter.serial_no,
            "name": voter.name,
            "gender": voter.gender,
            "photo": voter.photo,
        },
        "position_count": election.position_count,
        "positions": positions,
    }


@router.post("/ballot")
async def submit_terminal_ballot(
    payload: BallotSubmission,
    authorization: str | None = Header(default=None),
    session: AsyncSession = Depends(get_db_session),
) -> dict[str, object]:
    """Validate and commit one immutable ballot for the voter assigned to this terminal."""
    system = await _system_from_token(authorization, session, lock=True)
    key = str(payload.idempotency_key)
    previous = await session.get(IdempotencyKeyRecord, (BALLOT_ENDPOINT, key))
    if previous is not None:
        if (
            previous.system_id != system.id
            or previous.state != "COMPLETED"
            or previous.ballot_id is None
            or not isinstance(previous.response, dict)
            or previous.response.get("status") != "SUBMITTED"
            or previous.response.get("ballot_id") != previous.ballot_id
            or type(previous.response.get("vote_count")) is not int
        ):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail={"code": "IDEMPOTENCY_KEY_REUSED", "message": "This ballot request key has already been used"},
            )
        current_hash = _ballot_request_hash(
            election_id=previous.election_id,
            voter_id=previous.voter_id,
            system_id=system.id,
            payload=payload,
        )
        legacy_hash = _ballot_request_hash(
            election_id=previous.election_id,
            voter_id=previous.voter_id,
            system_id=system.id,
            payload=payload,
            include_assignment_token=False,
        )
        if previous.request_hash not in {current_hash, legacy_hash}:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail={"code": "IDEMPOTENCY_KEY_REUSED", "message": "This ballot request key belongs to a different voter or ballot"},
            )
        await session.commit()
        return {**previous.response, "idempotent": True}

    if (
        system.status != SystemStatus.OCCUPIED
        or system.current_voter_id is None
        or not system.assignment_token
        or payload.assignment_token != system.assignment_token
    ):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "STALE_ASSIGNMENT",
                "message": "This ballot belongs to an earlier terminal assignment. Reload the current voter.",
            },
        )

    if system.status != SystemStatus.OCCUPIED or system.current_voter_id is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "NO_ASSIGNED_VOTER", "message": "No voter is currently assigned to this voting system"},
        )
    election = await session.get(ElectionRecord, system.election_id, with_for_update=True)
    voter = await session.scalar(
        select(VoterRecord).where(VoterRecord.id == system.current_voter_id).with_for_update()
    )
    if election is None or election.status != "OPEN":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "ELECTION_NOT_OPEN", "message": "Voting is not open for this election"},
        )
    if voter is None or voter.election_id != election.id or voter.status != VoterStatus.BOOTH_ASSIGNED:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "VOTER_STATE_CONFLICT", "message": "The assigned voter is not ready to vote"},
        )

    positions = list(await session.scalars(
        select(PositionRecord)
        .where(PositionRecord.election_id == election.id)
        .order_by(PositionRecord.display_order, PositionRecord.id)
    ))
    selected_position_ids = [selection.position_id for selection in payload.selections]
    if (
        len(positions) != election.position_count
        or len(payload.selections) != election.position_count
        or len(set(selected_position_ids)) != election.position_count
    ):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={
                "code": "INVALID_POSITION_SELECTIONS",
                "message": f"Submit one selection for each of the {election.position_count} positions",
            },
        )
    positions_by_id = {position.id: position for position in positions}
    if set(selected_position_ids) != set(positions_by_id):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={"code": "INVALID_POSITION_SELECTIONS", "message": "Selections must match all positions in this election"},
        )

    vote_pairs: list[tuple[int, int]] = []
    for selection in payload.selections:
        position = positions_by_id[selection.position_id]
        if len(selection.candidate_ids) != position.max_choices or len(set(selection.candidate_ids)) != len(selection.candidate_ids):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail={
                    "code": "INVALID_CHOICE_COUNT",
                    "message": f"Select exactly {position.max_choices} candidate(s) for {position.name_en}",
                },
            )
        active_candidates = set(await session.scalars(
            select(CandidateRecord.id).where(
                CandidateRecord.position_id == position.id,
                CandidateRecord.id.in_(selection.candidate_ids),
                CandidateRecord.is_active.is_(True),
            )
        ))
        if active_candidates != set(selection.candidate_ids):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail={"code": "INVALID_CANDIDATE_SELECTION", "message": "A selected candidate is unavailable for that position"},
            )
        vote_pairs.extend((position.id, candidate_id) for candidate_id in selection.candidate_ids)

    if len(vote_pairs) != election.ballot_total:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "BALLOT_TOTAL_MISMATCH", "message": "Position limits do not match the election ballot total"},
        )

    request_hash = _ballot_request_hash(
        election_id=election.id,
        voter_id=voter.id,
        system_id=system.id,
        payload=payload,
    )

    idempotency_record = IdempotencyKeyRecord(
        endpoint=BALLOT_ENDPOINT,
        key=key,
        election_id=election.id,
        voter_id=voter.id,
        system_id=system.id,
        status_code=status.HTTP_102_PROCESSING,
        request_hash=request_hash,
        state="PROCESSING",
    )
    session.add(idempotency_record)
    try:
        await session.flush()
    except IntegrityError:
        await session.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "IDEMPOTENCY_KEY_REUSED", "message": "This ballot request key has already been used"},
        )

    ballot = BallotRecord(
        election_id=election.id,
        voter_id=voter.id,
        system_id=system.id,
        authorized_by=voter.vote_allowed_by,
        status="SUBMITTED",
    )
    session.add(ballot)
    await session.flush()
    session.add_all([
        VoteRecord(ballot_id=ballot.id, position_id=position_id, candidate_id=candidate_id)
        for position_id, candidate_id in vote_pairs
    ])
    voter.status = VoterStatus.VOTED
    voter.voted_at = datetime.now(timezone.utc)
    system.status = SystemStatus.FREE
    system.current_voter_id = None
    system.assignment_token = None
    session.add(AuditLogRecord(
        system_id=system.id,
        action="BALLOT_SUBMITTED",
        entity="ballots",
        entity_id=str(ballot.id),
        details={"election_id": election.id, "voter_id": voter.id, "vote_count": len(vote_pairs)},
    ))
    response = {"status": "SUBMITTED", "ballot_id": ballot.id, "vote_count": len(vote_pairs)}
    idempotency_record.status_code = status.HTTP_201_CREATED
    idempotency_record.state = "COMPLETED"
    idempotency_record.ballot_id = ballot.id
    idempotency_record.response = response
    try:
        await session.commit()
    except Exception:
        await session.rollback()
        raise
    await publish_booth_event(system.id, ballot_submitted_event(system.id))
    await publish_monitor_event({"type": "BOARD_CHANGED", "reason": "BALLOT_SUBMITTED"})
    return response
