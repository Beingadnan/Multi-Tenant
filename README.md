# Multi-Tenant SaaS API

A **production-grade** REST API showcasing enterprise SaaS patterns: multi-tenant PostgreSQL row-level security, JWT authentication with refresh token rotation, Redis-based blacklisting, and full observability with Prometheus + Grafana.

[![Node.js](https://img.shields.io/badge/Node.js-20-green)](https://nodejs.org)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-blue)](https://postgresql.org)
[![Redis](https://img.shields.io/badge/Redis-7-red)](https://redis.io)
[![Docker](https://img.shields.io/badge/Docker-Compose-2496ED)](https://docker.com)

---

## Architecture

```
┌──────────────────────────────────────────────────────────┐
│                      Docker Compose                       │
│                                                           │
│  ┌───────────┐   ┌────────────┐   ┌──────────────────┐  │
│  │  Node.js  │──▶│ PostgreSQL │   │     Redis 7      │  │
│  │  API :3000│──▶│  + RLS     │   │  Token Blacklist  │  │
│  └─────┬─────┘   │ :5432      │   │  Rate Limiting    │  │
│        │         └────────────┘   └──────────────────┘  │
│        │ /metrics                                         │
│  ┌─────▼──────┐  ┌────────────┐                          │
│  │ Prometheus │─▶│  Grafana   │                          │
│  │  :9090     │  │  :3001     │                          │
│  └────────────┘  └────────────┘                          │
└──────────────────────────────────────────────────────────┘
```

---

## Quick Start

```bash
# 1. Clone and navigate
git clone <repo-url>
cd multi-tenant

# 2. Copy environment (defaults work out of the box)
cp .env.example .env

# 3. Launch everything
docker compose up --build

# 4. API is live at http://localhost:3000
# 5. Grafana is live at http://localhost:3001 (admin/admin)
# 6. Prometheus at http://localhost:9090
```

---

## API Reference

### Authentication

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| `POST` | `/auth/register` | ❌ | Register tenant + owner user |
| `POST` | `/auth/login` | ❌ | Login, receive access + refresh tokens |
| `POST` | `/auth/refresh` | ❌ | Rotate refresh token |
| `POST` | `/auth/logout` | ✅ | Blacklist access + refresh tokens |
| `GET` | `/auth/me` | ✅ | Get current user info |

### Tenant Management

| Method | Endpoint | Role | Description |
|--------|----------|------|-------------|
| `GET` | `/tenants/me` | Any | Get current tenant info |
| `PUT` | `/tenants/me` | owner/admin | Update tenant name/metadata |
| `GET` | `/tenants/me/users` | owner/admin | List tenant users |

### Resources (Tenant-Scoped)

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/resources` | List resources (paginated, with search + tag filter) |
| `POST` | `/resources` | Create resource |
| `GET` | `/resources/:id` | Get resource by ID |
| `PUT` | `/resources/:id` | Update resource (JSONB deep-merge) |
| `DELETE` | `/resources/:id` | Soft-delete resource |

### System

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/health` | Health check (DB + Redis status) |
| `GET` | `/metrics` | Prometheus metrics scrape endpoint |

---

## Example Requests

### Register a New Tenant

```bash
curl -X POST http://localhost:3000/auth/register \
  -H "Content-Type: application/json" \
  -d '{
    "tenantName": "Acme Corp",
    "tenantSlug": "acme-corp",
    "email": "admin@acme.com",
    "password": "SecurePass1"
  }'
```

### Login

```bash
curl -X POST http://localhost:3000/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email": "admin@acme.com", "password": "SecurePass1"}'
```

### Create a Resource

```bash
curl -X POST http://localhost:3000/resources \
  -H "Authorization: Bearer <access_token>" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Q4 Report",
    "description": "Annual financial report",
    "data": {"fiscal_year": 2024, "currency": "USD"},
    "tags": ["finance", "report"]
  }'
```

### Rotate Refresh Token

```bash
curl -X POST http://localhost:3000/auth/refresh \
  -H "Content-Type: application/json" \
  -d '{"refreshToken": "<refresh_token>"}'
```

---

## Key Technical Features

### 🔐 JWT + Refresh Token Rotation
- **Access tokens**: 15-minute lifetime, signed with HS256
- **Refresh tokens**: 7-day lifetime, stored in PostgreSQL + Redis
- **Rotation**: Each refresh issues a new token pair and blacklists the old refresh JTI in Redis
- **Reuse detection**: Token "family" tracking — if a used refresh token is presented again, the **entire family is revoked** (signals token theft)
- **Logout**: Blacklists both access and refresh JTIs with TTL matching remaining token lifetime

### 🏢 PostgreSQL Row-Level Security (RLS)
Every request sets `SET LOCAL app.current_tenant_id = '<uuid>'` inside a transaction. PostgreSQL's RLS policies then automatically filter:
```sql
CREATE POLICY resources_tenant_isolation ON resources
  USING (
    tenant_id = NULLIF(current_setting('app.current_tenant_id', TRUE), '')::UUID
  );
```
This means even a SQL injection cannot leak cross-tenant data — the DB engine enforces isolation.

### 📊 Prometheus Metrics
| Metric | Type | Description |
|--------|------|-------------|
| `saas_http_requests_total` | Counter | Request count by method/route/status |
| `saas_http_request_duration_seconds` | Histogram | Latency (P50/P95/P99) |
| `saas_active_connections` | Gauge | Live HTTP connections |
| `saas_http_errors_total` | Counter | 4xx/5xx errors by type |
| `saas_token_operations_total` | Counter | issue/rotate/blacklist operations |
| `saas_auth_failures_total` | Counter | Failures by reason |
| `saas_db_query_duration_seconds` | Histogram | DB performance by operation |

### 📈 Grafana Dashboard (Auto-Provisioned)
Navigate to `http://localhost:3001` → **SaaS API** folder → **Multi-Tenant SaaS API** dashboard:
- Request throughput by route
- P50/P95/P99 latency heatmaps
- Error rate by HTTP status code
- Auth failure breakdown
- Token operation rates
- DB query performance
- Node.js heap + GC metrics

---

## Project Structure

```
├── src/
│   ├── config/          # DB pool, Redis client, Prometheus registry, Winston logger
│   ├── middleware/       # Auth, tenant context (RLS), rate limiter, error handler, metrics
│   ├── services/         # Business logic: auth, tenant, resource
│   ├── controllers/      # HTTP layer: request/response handling
│   ├── routes/           # Express routers with validation rules
│   └── db/migrations/    # PostgreSQL schema + RLS policies
├── monitoring/
│   ├── prometheus.yml
│   └── grafana/
│       ├── datasources/  # Auto-provisioned Prometheus datasource
│       └── dashboards/   # Pre-built JSON dashboard
├── Dockerfile            # Multi-stage build (non-root user)
├── docker-compose.yml    # Full 5-service orchestration
└── .env.example
```

---

## Security Considerations

- All secrets must be rotated in production (`JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`)
- `/metrics` endpoint should be firewalled or protected behind internal network in production
- RLS policies are enforced at the database engine level — not bypassable by application bugs
- Passwords hashed with bcrypt (cost factor 12)
- Helmet.js sets security headers on all responses
- Rate limiting on all endpoints, stricter on auth routes (10 req / 15 min)
# Multi-Tenant
