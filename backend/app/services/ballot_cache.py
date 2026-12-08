"""Best-effort Redis cache for immutable-looking ballot configuration.

PostgreSQL remains authoritative. A Redis outage or malformed cache entry is
treated as a cache miss and never blocks ballot setup or submission.
"""

import json
import logging

from app.settings import settings

try:
    import redis.asyncio as redis
except ImportError:  # pragma: no cover - exercised only before dependencies install
    redis = None


logger = logging.getLogger(__name__)
_CACHE_TTL_SECONDS = 300
_KEY_PREFIX = "avc:election:ballot-config:v1"
_client = None


def _cache_key(election_id: int) -> str:
    return f"{_KEY_PREFIX}:{election_id}"


async def _get_client():
    global _client
    if redis is None or not settings.redis_url:
        return None
    if _client is None:
        _client = redis.from_url(
            settings.redis_url,
            decode_responses=True,
            socket_connect_timeout=0.5,
            socket_timeout=0.5,
        )
    return _client


async def get_ballot_config(election_id: int) -> list[dict[str, object]] | None:
    client = await _get_client()
    if client is None:
        return None
    try:
        raw = await client.get(_cache_key(election_id))
        if not raw:
            return None
        value = json.loads(raw)
        if not isinstance(value, list):
            await client.delete(_cache_key(election_id))
            return None
        return value
    except Exception:
        logger.warning("Redis ballot-config read failed; using PostgreSQL", exc_info=True)
        return None


async def set_ballot_config(election_id: int, value: list[dict[str, object]]) -> None:
    client = await _get_client()
    if client is None:
        return
    try:
        await client.set(
            _cache_key(election_id),
            json.dumps(value, separators=(",", ":")),
            ex=_CACHE_TTL_SECONDS,
        )
    except Exception:
        logger.warning("Redis ballot-config write failed; PostgreSQL remains authoritative", exc_info=True)


async def invalidate_ballot_config(election_id: int) -> None:
    client = await _get_client()
    if client is None:
        return
    try:
        await client.delete(_cache_key(election_id))
    except Exception:
        logger.warning("Redis ballot-config invalidation failed", exc_info=True)


async def close_ballot_cache() -> None:
    global _client
    if _client is not None:
        await _client.aclose()
        _client = None
