"""Administrator election setup endpoints."""

from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth_dependencies import require_admin
from app.db.connection import get_db_session
from app.db.models import (
    AuditLogRecord,
    ElectionRecord,
    PositionRecord,
    StaffUserRecord,
)
from app.schemas.admin import (
    PositionCreateRequest,
    PositionUpdateRequest,
    PositionListResponse,
    PositionResponse,
)
from app.services.ballot_cache import invalidate_ballot_config


router = APIRouter(prefix="/admin", tags=["admin"])
_POSITIONS_SETUP_LOCK_ID = 741_628_451_034


@router.get("/positions", response_model=PositionListResponse)
async def list_positions(
    election_id: int | None = None,
    _: StaffUserRecord = Depends(require_admin),
    session: AsyncSession = Depends(get_db_session),
) -> PositionListResponse:
    """List positions for the current election and expose its setup status."""
    election_query = select(ElectionRecord).order_by(ElectionRecord.id.desc())
    if election_id is not None:
        election_query = select(ElectionRecord).where(ElectionRecord.id == election_id)
    election = await session.scalar(election_query.limit(1))
    if election is None:
        return PositionListResponse(
            election_id=None,
            election_name=None,
            election_status=None,
            positions=[],
        )

    positions = await session.scalars(
        select(PositionRecord)
        .where(PositionRecord.election_id == election.id)
        .order_by(PositionRecord.display_order)
    )
    return PositionListResponse(
        election_id=election.id,
        election_name=election.name,
        election_status=election.status,
        positions=list(positions),
    )


@router.post(
    "/positions",
    response_model=PositionResponse,
    status_code=status.HTTP_201_CREATED,
)
async def add_position(
    payload: PositionCreateRequest,
    _: StaffUserRecord = Depends(require_admin),
    session: AsyncSession = Depends(get_db_session),
) -> PositionRecord:
    """Add a named position and generate its public code from its database ID."""
    await session.execute(
        text("SELECT pg_advisory_xact_lock(:lock_id)"),
        {"lock_id": _POSITIONS_SETUP_LOCK_ID},
    )
    election = await session.get(ElectionRecord, payload.election_id, with_for_update=True)
    if election is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "ELECTION_NOT_CONFIGURED",
                "message": "Create an election before adding positions",
            },
        )
    if election.status != "DRAFT":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "ELECTION_CONFIGURATION_LOCKED",
                "message": "Positions cannot be changed after the election opens",
            },
        )

    existing = await session.scalars(
        select(PositionRecord.display_order).where(
            PositionRecord.election_id == election.id
        )
    )
    used_orders = set(existing)
    display_order = next(
        (slot for slot in range(1, election.position_count + 1) if slot not in used_orders),
        None,
    )
    if display_order is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "POSITION_LIMIT_REACHED",
                "message": f"This election already has all {election.position_count} configured positions",
            },
        )

    position = PositionRecord(
        election_id=election.id,
        code=f"pending-{uuid4().hex}",
        name_en=payload.name_en,
        name_ta=payload.name_ta,
        min_choices=payload.min_choices,
        max_choices=payload.max_choices,
        display_order=display_order,
    )
    session.add(position)
    await session.flush()
    position.code = f"AVC{position.id}"
    await session.flush()
    await session.refresh(position)
    await session.commit()
    await invalidate_ballot_config(election.id)
    return position


@router.put("/positions/{position_id}", response_model=PositionResponse)
async def update_position(
    position_id: int,
    payload: PositionUpdateRequest,
    admin: StaffUserRecord = Depends(require_admin),
    session: AsyncSession = Depends(get_db_session),
) -> PositionRecord:
    """Update a position's names and vote limits while its election is a draft."""
    await session.execute(
        text("SELECT pg_advisory_xact_lock(:lock_id)"),
        {"lock_id": _POSITIONS_SETUP_LOCK_ID},
    )
    position = await session.get(PositionRecord, position_id, with_for_update=True)
    if position is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "POSITION_NOT_FOUND", "message": "Position was not found"},
        )
    election = await session.get(ElectionRecord, position.election_id, with_for_update=True)
    if election is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "ELECTION_NOT_FOUND", "message": "Position election was not found"},
        )
    if election.status != "DRAFT":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "ELECTION_CONFIGURATION_LOCKED",
                "message": "Positions cannot be changed after the election opens",
            },
        )

    previous_values = {
        "name_en": position.name_en,
        "name_ta": position.name_ta,
        "min_choices": position.min_choices,
        "max_choices": position.max_choices,
    }
    position.name_en = payload.name_en
    position.name_ta = payload.name_ta
    position.min_choices = payload.min_choices
    position.max_choices = payload.max_choices
    session.add(AuditLogRecord(
        actor_id=admin.id,
        action="POSITION_UPDATED",
        entity="positions",
        entity_id=str(position.id),
        details={
            "election_id": election.id,
            "previous": previous_values,
            "updated": {
                "name_en": position.name_en,
                "name_ta": position.name_ta,
                "min_choices": position.min_choices,
                "max_choices": position.max_choices,
            },
        },
    ))
    await session.commit()
    await invalidate_ballot_config(election.id)
    await session.refresh(position)
    return position
