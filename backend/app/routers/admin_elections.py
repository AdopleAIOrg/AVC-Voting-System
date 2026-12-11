"""Administrator election creation and configuration endpoints."""

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth_dependencies import require_admin
from app.db.connection import get_db_session
from app.db.models import (
    AuditLogRecord,
    CandidateRecord,
    ElectionRecord,
    MonitorDeskRecord,
    PositionRecord,
    StaffRole,
    StaffUserRecord,
    VoterRecord,
    VotingSystemRecord,
)
from app.schemas.admin import (
    ElectionOptionResponse,
    ElectionCloseRequest,
    ElectionOpenRequest,
    ElectionSetupResponse,
    ElectionWriteRequest,
)
from app.services.ballot_cache import invalidate_ballot_config


router = APIRouter(prefix="/admin", tags=["admin elections"])
ELECTION_SETUP_LOCK_ID = 741_628_451_033


async def _election_readiness(
    election: ElectionRecord,
    session: AsyncSession,
    *,
    confirm_servers_healthy: bool = False,
) -> dict[str, object]:
    positions = list(await session.scalars(
        select(PositionRecord).where(PositionRecord.election_id == election.id)
    ))
    position_ids = [position.id for position in positions]
    candidate_counts: dict[int, int] = {}
    if position_ids:
        candidate_rows = await session.execute(
            select(CandidateRecord.position_id, func.count(CandidateRecord.id))
            .where(
                CandidateRecord.position_id.in_(position_ids),
                CandidateRecord.is_active.is_(True),
            )
            .group_by(CandidateRecord.position_id)
        )
        candidate_counts = {position_id: count for position_id, count in candidate_rows}

    voter_count = await session.scalar(
        select(func.count(VoterRecord.id)).where(VoterRecord.election_id == election.id)
    ) or 0
    desks = list(await session.scalars(
        select(MonitorDeskRecord).where(MonitorDeskRecord.election_id == election.id)
    ))
    assigned_desk_count = sum(1 for desk in desks if desk.officer_id is not None)
    active_officer_count = 0
    if desks:
        active_officer_count = await session.scalar(
            select(func.count(MonitorDeskRecord.id))
            .join(StaffUserRecord, StaffUserRecord.id == MonitorDeskRecord.officer_id)
            .where(
                MonitorDeskRecord.election_id == election.id,
                StaffUserRecord.is_active.is_(True),
                StaffUserRecord.role == StaffRole.MONITOR_OFFICER,
            )
        ) or 0
    system_count = await session.scalar(
        select(func.count(VotingSystemRecord.id)).where(
            VotingSystemRecord.election_id == election.id,
            VotingSystemRecord.is_active.is_(True),
        )
    ) or 0
    assigned_system_count = await session.scalar(
        select(func.count(VotingSystemRecord.id))
        .join(MonitorDeskRecord, MonitorDeskRecord.id == VotingSystemRecord.monitor_desk_id)
        .join(StaffUserRecord, StaffUserRecord.id == MonitorDeskRecord.officer_id)
        .where(
            VotingSystemRecord.election_id == election.id,
            MonitorDeskRecord.election_id == election.id,
            VotingSystemRecord.is_active.is_(True),
            StaffUserRecord.is_active.is_(True),
            StaffUserRecord.role == StaffRole.MONITOR_OFFICER,
        )
    ) or 0
    active_entry_officer_count = await session.scalar(
        select(func.count(StaffUserRecord.id)).where(
            StaffUserRecord.is_active.is_(True),
            StaffUserRecord.role == StaffRole.ENTRY_OFFICER,
        )
    ) or 0
    other_open_elections = await session.scalar(
        select(func.count(ElectionRecord.id)).where(
            ElectionRecord.status == "OPEN",
            ElectionRecord.id != election.id,
        )
    ) or 0

    max_choices = sum(position.max_choices for position in positions)
    candidate_requirements = [
        {
            "position_id": position.id,
            "position_name_ta": position.name_ta,
            "position_name_en": position.name_en,
            "required": position.max_choices,
            "actual": candidate_counts.get(position.id, 0),
            "ready": candidate_counts.get(position.id, 0) >= position.max_choices,
        }
        for position in sorted(positions, key=lambda item: (item.display_order, item.id))
    ]
    checks = {
        "positions": {
            "ready": len(positions) == election.position_count,
            "actual": len(positions),
            "expected": election.position_count,
        },
        "ballot_total": {
            "ready": max_choices == election.ballot_total,
            "actual": max_choices,
            "expected": election.ballot_total,
        },
        "candidates": {
            "ready": bool(positions) and all(item["ready"] for item in candidate_requirements),
            "actual": sum(candidate_counts.values()),
            "expected": "Each position must have at least its maximum choice count of active candidates",
            "positions": candidate_requirements,
        },
        "voters": {"ready": voter_count > 0, "actual": voter_count, "expected": "At least one voter"},
        "entry_officers": {
            "ready": active_entry_officer_count > 0,
            "actual": active_entry_officer_count,
            "expected": "At least one active entry officer",
        },
        "systems": {"ready": system_count > 0, "actual": system_count, "expected": "At least one active system"},
        "system_booth_officers": {
            "ready": system_count > 0 and assigned_system_count == system_count,
            "actual": f"{assigned_system_count} / {system_count} active systems",
            "expected": "Every active voting system is assigned to a booth with an active officer",
        },
        "booth_officers": {
            "ready": bool(desks) and assigned_desk_count == len(desks) and active_officer_count == len(desks),
            "actual": active_officer_count,
            "expected": f"Active booth officer assigned to all {len(desks)} booths",
        },
        "servers": {
            "ready": confirm_servers_healthy,
            "actual": "Confirmed by administrator" if confirm_servers_healthy else "Not confirmed",
            "expected": "At least 2 healthy API servers",
        },
        "single_open_election": {
            "ready": other_open_elections == 0,
            "actual": other_open_elections,
            "expected": "No other open election",
        },
    }
    required_checks = [value["ready"] for key, value in checks.items() if key != "servers"]
    return {
        "election_id": election.id,
        "election_name": election.name,
        "status": election.status,
        "checks": checks,
        "ready": all(required_checks),
        "can_open": all(value["ready"] for value in checks.values()),
    }


async def _lock_election_setup(session: AsyncSession) -> None:
    await session.execute(
        text("SELECT pg_advisory_xact_lock(:lock_id)"),
        {"lock_id": ELECTION_SETUP_LOCK_ID},
    )


async def _get_draft_election(
    election_id: int,
    session: AsyncSession,
) -> ElectionRecord:
    election = await session.scalar(
        select(ElectionRecord).where(ElectionRecord.id == election_id).with_for_update()
    )
    if election is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "ELECTION_NOT_FOUND", "message": "Election was not found"},
        )
    if election.status != "DRAFT":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "ELECTION_CONFIGURATION_LOCKED",
                "message": "Election details cannot be changed after the election opens",
            },
        )
    return election


@router.post(
    "/elections",
    response_model=ElectionSetupResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_election(
    payload: ElectionWriteRequest,
    response: Response,
    _: StaffUserRecord = Depends(require_admin),
    session: AsyncSession = Depends(get_db_session),
) -> ElectionRecord:
    """Create a new draft election."""
    await _lock_election_setup(session)
    existing = await session.scalar(
        select(ElectionRecord)
        .where(
            func.lower(ElectionRecord.name) == payload.name.casefold(),
            ElectionRecord.election_date == payload.election_date,
            ElectionRecord.status == "DRAFT",
        )
        .order_by(ElectionRecord.id.desc())
        .limit(1)
        .with_for_update()
    )
    if existing is not None:
        response.status_code = status.HTTP_200_OK
        return existing

    election = ElectionRecord(
        name=payload.name,
        election_date=payload.election_date,
        ballot_total=23,
        position_count=payload.position_count or 7,
        status="DRAFT",
    )
    session.add(election)
    await session.flush()
    await session.refresh(election)
    await session.commit()
    return election


@router.get("/elections", response_model=list[ElectionOptionResponse])
async def list_elections(
    _: StaffUserRecord = Depends(require_admin),
    session: AsyncSession = Depends(get_db_session),
) -> list[ElectionRecord]:
    """List elections for administrator election selectors."""
    elections = await session.scalars(
        select(ElectionRecord).order_by(ElectionRecord.id.desc())
    )
    return list(elections)


@router.get("/elections/{election_id}", response_model=ElectionSetupResponse)
async def get_election(
    election_id: int,
    _: StaffUserRecord = Depends(require_admin),
    session: AsyncSession = Depends(get_db_session),
) -> ElectionRecord:
    """Get one election by its ID."""
    election = await session.get(ElectionRecord, election_id)
    if election is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "ELECTION_NOT_FOUND", "message": "Election was not found"},
        )
    return election


@router.put("/elections/{election_id}", response_model=ElectionSetupResponse)
async def replace_election(
    election_id: int,
    payload: ElectionWriteRequest,
    _: StaffUserRecord = Depends(require_admin),
    session: AsyncSession = Depends(get_db_session),
) -> ElectionRecord:
    """Replace the editable details of a draft election."""
    await _lock_election_setup(session)
    election = await _get_draft_election(election_id, session)
    if payload.position_count is not None:
        existing_position_count = await session.scalar(
            select(func.count(PositionRecord.id)).where(PositionRecord.election_id == election.id)
        ) or 0
        if payload.position_count < existing_position_count:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail={
                    "code": "POSITION_COUNT_BELOW_CONFIGURED",
                    "message": (
                        f"Position count cannot be reduced below the {existing_position_count} "
                        "positions already configured."
                    ),
                },
            )
        election.position_count = payload.position_count
    election.name = payload.name
    election.election_date = payload.election_date
    await session.flush()
    await session.refresh(election)
    await session.commit()
    return election


@router.get("/election/readiness")
async def get_election_readiness(
    election_id: int | None = Query(default=None, gt=0),
    _: StaffUserRecord = Depends(require_admin),
    session: AsyncSession = Depends(get_db_session),
) -> dict[str, object] | None:
    """Return setup checks required before opening the selected draft election."""
    election_query = select(ElectionRecord).order_by(ElectionRecord.id.desc())
    if election_id is not None:
        election_query = select(ElectionRecord).where(ElectionRecord.id == election_id)
    election = await session.scalar(election_query.limit(1))
    if election is None:
        return None
    return await _election_readiness(election, session)


@router.post("/election/open", response_model=ElectionSetupResponse)
async def open_election(
    payload: ElectionOpenRequest,
    admin: StaffUserRecord = Depends(require_admin),
    session: AsyncSession = Depends(get_db_session),
) -> ElectionRecord:
    """Open the selected draft election only after every pre-flight check passes."""
    await _lock_election_setup(session)
    election = await session.scalar(
        (select(ElectionRecord).where(ElectionRecord.id == payload.election_id)
         if payload.election_id is not None else select(ElectionRecord).order_by(ElectionRecord.id.desc()).limit(1))
        .with_for_update()
    )
    if election is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "ELECTION_NOT_CONFIGURED", "message": "Create an election before opening it"},
        )
    if election.status != "DRAFT":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "ELECTION_NOT_DRAFT", "message": "Only a draft election can be opened"},
        )

    readiness = await _election_readiness(
        election,
        session,
        confirm_servers_healthy=payload.confirm_servers_healthy,
    )
    if not readiness["can_open"]:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "ELECTION_NOT_READY",
                "message": "Complete every pre-flight check before opening the election",
                "readiness": readiness,
            },
        )

    election.status = "OPEN"
    election.start_time = func.now()
    session.add(AuditLogRecord(
        actor_id=admin.id,
        action="ELECTION_OPENED",
        entity="elections",
        entity_id=str(election.id),
        details={"name": election.name, "ballot_total": election.ballot_total},
    ))
    await session.commit()
    await invalidate_ballot_config(election.id)
    await session.refresh(election)
    return election


@router.post("/election/close", response_model=ElectionSetupResponse)
async def close_election(
    payload: ElectionCloseRequest,
    admin: StaffUserRecord = Depends(require_admin),
    session: AsyncSession = Depends(get_db_session),
) -> ElectionRecord:
    """Stop the currently open election and record the administrator action."""
    await _lock_election_setup(session)
    election = await session.scalar(
        (select(ElectionRecord).where(ElectionRecord.id == payload.election_id)
         if payload.election_id is not None else select(ElectionRecord).order_by(ElectionRecord.id.desc()).limit(1))
        .with_for_update()
    )
    if election is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "ELECTION_NOT_CONFIGURED", "message": "Create an election before stopping it"},
        )
    if election.status != "OPEN":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "ELECTION_NOT_OPEN", "message": "Only an open election can be stopped"},
        )

    election.status = "CLOSED"
    election.end_time = func.now()
    session.add(AuditLogRecord(
        actor_id=admin.id,
        action="ELECTION_CLOSED",
        entity="elections",
        entity_id=str(election.id),
        details={"name": election.name},
    ))
    await session.commit()
    await invalidate_ballot_config(election.id)
    await session.refresh(election)
    return election
