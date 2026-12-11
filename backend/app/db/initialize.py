"""Initialize the election schema and default administrator at startup."""

import asyncio

from sqlalchemy import text

from app.db import Base
from app.db.connection import engine
from app.db.views import DASHBOARD_VIEW_DDL
from app.security import hash_password
from app.settings import settings


# Serialize create_all across API workers starting against the same database.
_SCHEMA_INIT_LOCK_ID = 741_628_451_031


async def initialize_database() -> None:
    """Create missing tables and apply registered PostgreSQL schema DDL."""
    async with engine.begin() as connection:
        if connection.dialect.name != "postgresql":
            raise RuntimeError("Election schema initialization requires PostgreSQL")

        await connection.execute(
            text("SELECT pg_advisory_xact_lock(:lock_id)"),
            {"lock_id": _SCHEMA_INIT_LOCK_ID},
        )
        await connection.run_sync(Base.metadata.create_all)
        # Keep existing databases aligned with the ballot/idempotency invariants.
        # This is intentionally a schema migration only; voting data is not
        # deleted automatically during application startup.
        await connection.execute(text("DROP INDEX IF EXISTS ux_one_ballot_per_voter"))
        await connection.execute(text(
            """
            CREATE UNIQUE INDEX IF NOT EXISTS ux_one_ballot_per_election_voter
            ON ballots (election_id, voter_id)
            """
        ))

        existing_admin_id = await connection.scalar(text(
            "SELECT id FROM staff_users WHERE role = 'ADMIN' LIMIT 1"
        ))
        if existing_admin_id is None:
            username_exists = await connection.scalar(
                text("SELECT id FROM staff_users WHERE username = :username"),
                {"username": settings.default_admin_username},
            )
            if username_exists is not None:
                raise RuntimeError(
                    f"Cannot create default administrator: username "
                    f"'{settings.default_admin_username}' is already in use"
                )

            password_hash = await asyncio.to_thread(
                hash_password,
                settings.default_admin_password.get_secret_value(),
            )
            await connection.execute(
                text(
                    """
                    INSERT INTO staff_users
                        (username, full_name, password_hash, role, is_active)
                    VALUES
                        (:username, :full_name, :password_hash, 'ADMIN', TRUE)
                    """
                ),
                {
                    "username": settings.default_admin_username,
                    "full_name": settings.default_admin_full_name,
                    "password_hash": password_hash,
                },
            )
        await connection.execute(text(
            """
            ALTER TABLE idempotency_keys
                ADD COLUMN IF NOT EXISTS election_id SMALLINT
                    REFERENCES elections(id),
                ADD COLUMN IF NOT EXISTS voter_id INTEGER
                    REFERENCES voters(id),
                ADD COLUMN IF NOT EXISTS ballot_id BIGINT
                    REFERENCES ballots(id),
                ADD COLUMN IF NOT EXISTS request_hash VARCHAR(64),
                ADD COLUMN IF NOT EXISTS state TEXT NOT NULL DEFAULT 'PROCESSING'
            """
        ))
        await connection.execute(text(
            """
            DO $$ BEGIN
                IF NOT EXISTS (
                    SELECT 1 FROM pg_constraint
                    WHERE conname = 'ck_idempotency_state'
                      AND conrelid = 'idempotency_keys'::regclass
                ) THEN
                    ALTER TABLE idempotency_keys
                    ADD CONSTRAINT ck_idempotency_state
                    CHECK (state IN ('PROCESSING', 'COMPLETED', 'FAILED'));
                END IF;
            END $$;
            """
        ))
        await connection.execute(text(
            """
            CREATE INDEX IF NOT EXISTS ix_idem_ballot
            ON idempotency_keys (ballot_id)
            """
        ))
        await connection.execute(text(
            """
            CREATE INDEX IF NOT EXISTS ix_idem_voter
            ON idempotency_keys (election_id, voter_id)
            """
        ))
        await connection.execute(text(
            """
            CREATE INDEX IF NOT EXISTS ix_voters_election_entered_at
            ON voters (election_id, entered_at)
            """
        ))
        await connection.execute(text(
            """
            CREATE INDEX IF NOT EXISTS ix_voters_election_voted_at
            ON voters (election_id, voted_at)
            """
        ))
        await connection.execute(text(
            "ALTER TABLE voting_systems ADD COLUMN IF NOT EXISTS assignment_token TEXT"
        ))
        # Do not delete or flush application data during startup. Existing
        # legacy idempotency rows must be migrated or cleared explicitly by
        # an operator before these columns can become mandatory.
        await connection.execute(text(
            """
            DO $$ BEGIN
                IF NOT EXISTS (
                    SELECT 1
                    FROM idempotency_keys
                    WHERE election_id IS NULL
                       OR voter_id IS NULL
                       OR request_hash IS NULL
                ) THEN
                    ALTER TABLE idempotency_keys
                        ALTER COLUMN election_id SET NOT NULL,
                        ALTER COLUMN voter_id SET NOT NULL,
                        ALTER COLUMN request_hash SET NOT NULL;
                END IF;
            END $$;
            """
        ))
        # create_all creates this field for new databases but does not update
        # an existing voters table, so apply this additive change explicitly.
        await connection.execute(
            text("ALTER TABLE voters ADD COLUMN IF NOT EXISTS father_husband_name TEXT")
        )
        await connection.execute(
            text("ALTER TABLE voters ADD COLUMN IF NOT EXISTS thokuthi VARCHAR(100)")
        )
        for statement in DASHBOARD_VIEW_DDL:
            await connection.execute(text(statement))
        await connection.execute(
            text(
                """
                DO $$ BEGIN
                    IF EXISTS (
                        SELECT 1 FROM information_schema.columns
                        WHERE table_schema = current_schema()
                          AND table_name = 'voters'
                          AND column_name = 'photo_path'
                    ) THEN
                        IF EXISTS (
                            SELECT 1 FROM information_schema.columns
                            WHERE table_schema = current_schema()
                              AND table_name = 'voters'
                              AND column_name = 'photo'
                        ) THEN
                            UPDATE voters SET photo = COALESCE(photo, photo_path);
                            ALTER TABLE voters DROP COLUMN photo_path;
                        ELSE
                            ALTER TABLE voters RENAME COLUMN photo_path TO photo;
                        END IF;
                    ELSIF NOT EXISTS (
                        SELECT 1 FROM information_schema.columns
                        WHERE table_schema = current_schema()
                          AND table_name = 'voters'
                          AND column_name = 'photo'
                    ) THEN
                        ALTER TABLE voters ADD COLUMN photo TEXT;
                    END IF;
                END $$;
                """
            )
        )
        await connection.execute(text("ALTER TABLE elections ADD COLUMN IF NOT EXISTS start_time TIMESTAMPTZ"))
        await connection.execute(text("ALTER TABLE elections ADD COLUMN IF NOT EXISTS end_time TIMESTAMPTZ"))
        await connection.execute(text(
            "ALTER TABLE elections ADD COLUMN IF NOT EXISTS position_count SMALLINT NOT NULL DEFAULT 7"
        ))
        await connection.execute(text(
            """
            DO $$ BEGIN
                IF NOT EXISTS (
                    SELECT 1 FROM pg_constraint
                    WHERE conname = 'ck_elections_position_count_positive'
                      AND conrelid = 'elections'::regclass
                ) THEN
                    ALTER TABLE elections
                    ADD CONSTRAINT ck_elections_position_count_positive CHECK (position_count > 0);
                END IF;
            END $$;
            """
        ))
        await connection.execute(text(
            """
            DO $$ BEGIN
                IF EXISTS (
                    SELECT 1 FROM information_schema.columns
                    WHERE table_schema = current_schema()
                      AND table_name = 'elections'
                      AND column_name IN ('start_time', 'end_time')
                      AND data_type = 'time without time zone'
                ) THEN
                    ALTER TABLE elections DROP CONSTRAINT IF EXISTS ck_elections_time_range;
                END IF;
                IF EXISTS (
                    SELECT 1 FROM information_schema.columns
                    WHERE table_schema = current_schema()
                      AND table_name = 'elections'
                      AND column_name = 'start_time'
                      AND data_type = 'time without time zone'
                ) THEN
                    ALTER TABLE elections ALTER COLUMN start_time TYPE TIMESTAMPTZ
                    USING NULL::TIMESTAMPTZ;
                END IF;
                IF EXISTS (
                    SELECT 1 FROM information_schema.columns
                    WHERE table_schema = current_schema()
                      AND table_name = 'elections'
                      AND column_name = 'end_time'
                      AND data_type = 'time without time zone'
                ) THEN
                    ALTER TABLE elections ALTER COLUMN end_time TYPE TIMESTAMPTZ
                    USING NULL::TIMESTAMPTZ;
                END IF;
                IF NOT EXISTS (
                    SELECT 1 FROM pg_constraint WHERE conname = 'ck_elections_time_range'
                ) THEN
                    ALTER TABLE elections
                    ADD CONSTRAINT ck_elections_time_range
                    CHECK (start_time IS NULL OR end_time IS NULL OR end_time > start_time);
                END IF;
            END $$;
            """
        ))

        # Normalize generated system names to one global SYSTEM A{system_no} sequence.
        legacy_systems = await connection.execute(text(
            """
            SELECT id, system_no
            FROM voting_systems
            WHERE name ~ '^(Voting System [0-9]+|SYSTEM [A-Z]+[0-9]+)$'
            ORDER BY system_no
            """
        ))
        for row in legacy_systems:
            new_name = f"SYSTEM A{row.system_no}"
            await connection.execute(
                text("UPDATE voting_systems SET name = :name WHERE id = :system_id"),
                {"name": new_name, "system_id": row.id},
            )
