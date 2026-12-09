# Run with Docker

The Compose stack runs the React frontend, FastAPI backend, PostgreSQL, and
Redis. PostgreSQL, uploaded media, report exports, and Redis data use named
volumes so they survive container replacement.

## Start

From the repository root, copy the example environment file and replace every
`replace_...` value with unique secrets. Keep the PostgreSQL password URL-safe
(letters and numbers) because Compose uses it in the database connection URL.

```powershell
Copy-Item .env.docker.example .env
docker compose up --build -d
```

Open <http://localhost:8080> (or the port set by `APP_PORT`). The API is
available through the same origin under `/api`. On first startup, the backend
creates its schema and creates the configured default administrator if the
database has no administrator yet.

## Stop

```powershell
docker compose down
```

The named data volumes are retained. To remove them and permanently delete the
database, media, exports, and Redis data, use `docker compose down --volumes`.

For an HTTPS deployment, terminate TLS in a trusted reverse proxy and set
`AUTH_COOKIE_SECURE=true` in `.env`.
