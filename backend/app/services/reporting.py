"""Election-scoped report queries and publication checks."""

from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import (
    BallotRecord,
    ElectionRecord,
    PositionRecord,
    VoterRecord,
    VoterStatus,
    VoteRecord,
)
from app.db.views import ElectionResultsView, ThokuthiGenderCountView, VoterSummaryView


try:
    REPORT_TIMEZONE = ZoneInfo("Asia/Kolkata")
except ZoneInfoNotFoundError:
    REPORT_TIMEZONE = timezone(timedelta(hours=5, minutes=30), name="Asia/Kolkata")


class ReportUnavailableError(Exception):
    """Raised when a report is requested before its release conditions are met."""


def election_is_closed(election: ElectionRecord) -> bool:
    return election.status in {"CLOSED", "PUBLISHED"}


async def get_voter_summary(session: AsyncSession, election_id: int) -> dict[str, int]:
    summary = await session.scalar(
        select(VoterSummaryView).where(VoterSummaryView.election_id == election_id)
    )
    if summary is None:
        return {
            "total_voters": 0,
            "entered_voters": 0,
            "voted_voters": 0,
            "not_entered_voters": 0,
        }
    return {
        "total_voters": summary.total_voters,
        "entered_voters": summary.entered_voters,
        "voted_voters": summary.voted_voters,
        "not_entered_voters": summary.not_entered_voters,
    }


def _aware_report_time(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=REPORT_TIMEZONE)
    return value


def _activity_window(election: ElectionRecord) -> tuple[datetime, datetime]:
    if election.start_time is None:
        raise ReportUnavailableError("Set the election start time before viewing hourly activity.")

    start_time = _aware_report_time(election.start_time)
    end_time = _aware_report_time(election.end_time) if election.end_time else datetime.now(timezone.utc)
    now = datetime.now(timezone.utc)
    if end_time > now:
        end_time = now
    if end_time <= start_time:
        raise ReportUnavailableError("The election end time must be after its start time.")
    return start_time.astimezone(REPORT_TIMEZONE), end_time.astimezone(REPORT_TIMEZONE)


async def get_hourly_activity_report(
    session: AsyncSession,
    election: ElectionRecord,
) -> dict[str, object]:
    """Aggregate entry and vote timestamps into one-hour election-window buckets."""
    local_start, local_end = _activity_window(election)
    first_bucket = local_start.replace(minute=0, second=0, microsecond=0)
    buckets: list[dict[str, object]] = []
    bucket_lookup: dict[datetime, dict[str, object]] = {}
    bucket_start = first_bucket
    while bucket_start < local_end:
        bucket_end = min(bucket_start + timedelta(hours=1), local_end)
        bucket = {
            "start_time": bucket_start.isoformat(),
            "end_time": bucket_end.isoformat(),
            "label": bucket_start.strftime("%H:%M"),
            "entered": 0,
            "voted": 0,
        }
        buckets.append(bucket)
        bucket_lookup[bucket_start] = bucket
        bucket_start += timedelta(hours=1)

    entry_hour = func.date_trunc("hour", VoterRecord.entered_at, "Asia/Kolkata")
    vote_hour = func.date_trunc("hour", VoterRecord.voted_at, "Asia/Kolkata")
    entry_rows = await session.execute(
        select(entry_hour.label("hour"), func.count(VoterRecord.id).label("count"))
        .where(
            VoterRecord.election_id == election.id,
            VoterRecord.entered_at >= local_start,
            VoterRecord.entered_at < local_end,
        )
        .group_by(entry_hour)
        .order_by(entry_hour)
    )
    vote_rows = await session.execute(
        select(vote_hour.label("hour"), func.count(VoterRecord.id).label("count"))
        .where(
            VoterRecord.election_id == election.id,
            VoterRecord.voted_at >= local_start,
            VoterRecord.voted_at < local_end,
        )
        .group_by(vote_hour)
        .order_by(vote_hour)
    )

    for hour, count in entry_rows:
        hour_local = _aware_report_time(hour).astimezone(REPORT_TIMEZONE).replace(minute=0, second=0, microsecond=0)
        if hour_local in bucket_lookup:
            bucket_lookup[hour_local]["entered"] = count
    for hour, count in vote_rows:
        hour_local = _aware_report_time(hour).astimezone(REPORT_TIMEZONE).replace(minute=0, second=0, microsecond=0)
        if hour_local in bucket_lookup:
            bucket_lookup[hour_local]["voted"] = count

    return {
        "from": local_start.isoformat(),
        "to": local_end.isoformat(),
        "interval": "hour",
        "timezone": "Asia/Kolkata",
        "available": True,
        "items": buckets,
        "totals": {
            "entered": sum(int(item["entered"]) for item in buckets),
            "voted": sum(int(item["voted"]) for item in buckets),
        },
    }


async def get_thokuthi_gender_report(
    session: AsyncSession,
    election_id: int,
) -> dict[str, object]:
    rows = await session.scalars(
        select(ThokuthiGenderCountView)
        .where(ThokuthiGenderCountView.election_id == election_id)
        .order_by(ThokuthiGenderCountView.thokuthi, ThokuthiGenderCountView.gender)
    )
    return {
        "items": [
            {
                "thokuthi": row.thokuthi or None,
                "gender": row.gender or None,
                "voter_count": row.voter_count,
            }
            for row in rows
        ],
    }


async def get_turnout_report(session: AsyncSession, election: ElectionRecord) -> dict[str, object]:
    try:
        activity = await get_hourly_activity_report(session, election)
        hourly = [
            {"hour": item["start_time"], "entered": item["entered"], "voted": item["voted"]}
            for item in activity["items"]
        ]
    except ReportUnavailableError:
        entry_hour = func.date_trunc("hour", VoterRecord.entered_at, "Asia/Kolkata")
        vote_hour = func.date_trunc("hour", VoterRecord.voted_at, "Asia/Kolkata")
        entry_rows = await session.execute(
            select(entry_hour.label("hour"), func.count(VoterRecord.id).label("count"))
            .where(VoterRecord.election_id == election.id, VoterRecord.entered_at.is_not(None))
            .group_by(entry_hour)
            .order_by(entry_hour)
        )
        vote_rows = await session.execute(
            select(vote_hour.label("hour"), func.count(VoterRecord.id).label("count"))
            .where(VoterRecord.election_id == election.id, VoterRecord.voted_at.is_not(None))
            .group_by(vote_hour)
            .order_by(vote_hour)
        )
        hourly_by_time: dict[datetime, dict[str, int]] = {}
        for hour, count in entry_rows:
            hourly_by_time.setdefault(hour, {"entered": 0, "voted": 0})["entered"] = count
        for hour, count in vote_rows:
            hourly_by_time.setdefault(hour, {"entered": 0, "voted": 0})["voted"] = count
        hourly = [
            {"hour": hour.isoformat(), **counts}
            for hour, counts in sorted(hourly_by_time.items())
        ]

    return {
        "election_id": election.id,
        "election_name": election.name,
        "election_status": election.status,
        "summary": await get_voter_summary(session, election.id),
        "hourly": hourly,
    }


async def get_reconciliation_report(
    session: AsyncSession,
    election: ElectionRecord,
) -> dict[str, object]:
    voted_voters = await session.scalar(
        select(func.count(VoterRecord.id)).where(
            VoterRecord.election_id == election.id,
            VoterRecord.status == VoterStatus.VOTED,
        )
    ) or 0
    valid_ballots = await session.scalar(
        select(func.count(BallotRecord.id)).where(
            BallotRecord.election_id == election.id,
            BallotRecord.status == "SUBMITTED",
        )
    ) or 0
    submitted_votes = await session.scalar(
        select(func.count(VoteRecord.id))
        .join(BallotRecord, BallotRecord.id == VoteRecord.ballot_id)
        .where(
            BallotRecord.election_id == election.id,
            BallotRecord.status == "SUBMITTED",
        )
    ) or 0
    expected_votes = valid_ballots * election.ballot_total
    checks = {
        "voted_voters_match_valid_ballots": voted_voters == valid_ballots,
        "vote_rows_match_ballot_total": submitted_votes == expected_votes,
    }
    passed = all(checks.values())
    closed = election_is_closed(election)
    return {
        "election_id": election.id,
        "election_status": election.status,
        "is_closed": closed,
        "voted_voters": voted_voters,
        "valid_ballots": valid_ballots,
        "submitted_votes": submitted_votes,
        "expected_votes": expected_votes,
        "ballot_total": election.ballot_total,
        "checks": checks,
        "passed": passed,
        "ready_to_publish": closed and passed,
    }


async def get_dashboard_overview(
    session: AsyncSession,
    election: ElectionRecord,
) -> dict[str, object]:
    """Build the complete admin dashboard payload for one election."""
    summary = await get_voter_summary(session, election.id)
    try:
        activity = await get_hourly_activity_report(session, election)
    except ReportUnavailableError as exc:
        activity = {
            "from": None,
            "to": None,
            "interval": "hour",
            "timezone": "Asia/Kolkata",
            "items": [],
            "totals": {"entered": 0, "voted": 0},
            "available": False,
            "message": str(exc),
        }
    reconciliation = await get_reconciliation_report(session, election)
    thokuthi_gender = await get_thokuthi_gender_report(session, election.id)
    total_voters = int(summary["total_voters"])
    voted_voters = int(summary["voted_voters"])
    turnout_percentage = (voted_voters / total_voters * 100) if total_voters else 0
    return {
        "election_id": election.id,
        "election_name": election.name,
        "election_status": election.status,
        "summary": summary,
        "turnout": {"percentage": round(turnout_percentage, 2)},
        "reconciliation": reconciliation,
        "thokuthi_gender": thokuthi_gender,
        "activity": activity,
    }


async def get_final_results(
    session: AsyncSession,
    election: ElectionRecord,
) -> dict[str, list[dict[str, object]]]:
    if election.status not in {"OPEN", "CLOSED", "PUBLISHED"}:
        raise ReportUnavailableError("Results are available once the election is open.")
    if election_is_closed(election):
        reconciliation = await get_reconciliation_report(session, election)
        if not reconciliation["passed"]:
            raise ReportUnavailableError("Results are hidden until election reconciliation passes.")

    positions = await session.scalars(
        select(PositionRecord)
        .where(PositionRecord.election_id == election.id)
        .order_by(PositionRecord.display_order)
    )
    position_rows = [
        {
            "position_id": position.id,
            "position_name": position.name_en,
            "position_name_ta": position.name_ta,
            "display_order": position.display_order,
            "candidates": [],
        }
        for position in positions
    ]
    positions_by_id = {position["position_id"]: position for position in position_rows}

    rows = await session.scalars(
        select(ElectionResultsView)
        .where(ElectionResultsView.election_id == election.id)
        .order_by(
            ElectionResultsView.display_order,
            ElectionResultsView.vote_count.desc(),
            ElectionResultsView.ballot_no,
        )
    )
    flat_results: list[dict[str, object]] = []
    for row in rows:
        result = {
            "position_id": row.position_id,
            "position_name": row.position_name,
            "position_name_ta": row.position_name_ta,
            "display_order": row.display_order,
            "candidate_id": row.candidate_id,
            "ballot_no": row.ballot_no,
            "candidate_ta": row.candidate_ta,
            "candidate_en": row.candidate_en,
            "photo_url": row.photo_url,
            "vote_count": row.vote_count,
        }
        flat_results.append(result)
        position = positions_by_id.get(row.position_id)
        if position is not None:
            position["candidates"].append(result)

    return {"positions": position_rows, "results": flat_results}
