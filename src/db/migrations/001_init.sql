-- =============================================================
-- Multi-Tenant SaaS API — Database Schema
-- PostgreSQL 16 with Row-Level Security (RLS)
-- =============================================================

-- ─── Extensions ─────────────────────────────────────────────────
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- =============================================================
-- TENANTS
-- =============================================================
CREATE TABLE IF NOT EXISTS tenants (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name        VARCHAR(255) NOT NULL,
  slug        VARCHAR(100) NOT NULL UNIQUE,
  plan        VARCHAR(50)  NOT NULL DEFAULT 'free' CHECK (plan IN ('free', 'pro', 'enterprise')),
  is_active   BOOLEAN      NOT NULL DEFAULT TRUE,
  metadata    JSONB                 DEFAULT '{}',
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_tenants_slug     ON tenants (slug);
CREATE INDEX idx_tenants_is_active ON tenants (is_active);

-- =============================================================
-- USERS
-- =============================================================
CREATE TABLE IF NOT EXISTS users (
  id            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id     UUID         NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  email         VARCHAR(255) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  role          VARCHAR(50)  NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'admin', 'member')),
  is_active     BOOLEAN      NOT NULL DEFAULT TRUE,
  last_login_at TIMESTAMPTZ,
  created_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, email)
);

CREATE INDEX idx_users_tenant_id ON users (tenant_id);
CREATE INDEX idx_users_email     ON users (email);

-- =============================================================
-- RESOURCES  (generic tenant-scoped entity)
-- =============================================================
CREATE TABLE IF NOT EXISTS resources (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id   UUID         NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  created_by  UUID         NOT NULL REFERENCES users(id)   ON DELETE SET NULL,
  name        VARCHAR(255) NOT NULL,
  description TEXT,
  data        JSONB                 DEFAULT '{}',
  tags        TEXT[]                DEFAULT '{}',
  is_active   BOOLEAN      NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_resources_tenant_id  ON resources (tenant_id);
CREATE INDEX idx_resources_created_by ON resources (created_by);
CREATE INDEX idx_resources_tags       ON resources USING GIN (tags);
CREATE INDEX idx_resources_data       ON resources USING GIN (data);

-- =============================================================
-- REFRESH TOKENS  (persisted for rotation audit trail)
-- =============================================================
CREATE TABLE IF NOT EXISTS refresh_tokens (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id     UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tenant_id   UUID         NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  jti         VARCHAR(255) NOT NULL UNIQUE,
  family      VARCHAR(255) NOT NULL,         -- rotation family ID (detect token reuse)
  is_revoked  BOOLEAN      NOT NULL DEFAULT FALSE,
  expires_at  TIMESTAMPTZ  NOT NULL,
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_refresh_tokens_user_id ON refresh_tokens (user_id);
CREATE INDEX idx_refresh_tokens_jti     ON refresh_tokens (jti);
CREATE INDEX idx_refresh_tokens_family  ON refresh_tokens (family);

-- =============================================================
-- AUDIT LOG
-- =============================================================
CREATE TABLE IF NOT EXISTS audit_logs (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id   UUID         REFERENCES tenants(id) ON DELETE SET NULL,
  user_id     UUID         REFERENCES users(id)   ON DELETE SET NULL,
  action      VARCHAR(100) NOT NULL,
  entity      VARCHAR(100),
  entity_id   UUID,
  metadata    JSONB                 DEFAULT '{}',
  ip_address  INET,
  user_agent  TEXT,
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_audit_logs_tenant_id ON audit_logs (tenant_id);
CREATE INDEX idx_audit_logs_user_id   ON audit_logs (user_id);
CREATE INDEX idx_audit_logs_action    ON audit_logs (action);
CREATE INDEX idx_audit_logs_created_at ON audit_logs (created_at DESC);

-- =============================================================
-- ROW-LEVEL SECURITY
-- =============================================================

-- ─── Users RLS ──────────────────────────────────────────────────
ALTER TABLE users ENABLE ROW LEVEL SECURITY;

CREATE POLICY users_tenant_isolation ON users
  USING (
    tenant_id = NULLIF(current_setting('app.current_tenant_id', TRUE), '')::UUID
  );

-- ─── Resources RLS ──────────────────────────────────────────────
ALTER TABLE resources ENABLE ROW LEVEL SECURITY;

CREATE POLICY resources_tenant_isolation ON resources
  USING (
    tenant_id = NULLIF(current_setting('app.current_tenant_id', TRUE), '')::UUID
  );

-- ─── Refresh Tokens RLS ─────────────────────────────────────────
ALTER TABLE refresh_tokens ENABLE ROW LEVEL SECURITY;

CREATE POLICY refresh_tokens_tenant_isolation ON refresh_tokens
  USING (
    tenant_id = NULLIF(current_setting('app.current_tenant_id', TRUE), '')::UUID
  );

-- ─── Audit Logs RLS ─────────────────────────────────────────────
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;

CREATE POLICY audit_logs_tenant_isolation ON audit_logs
  USING (
    tenant_id = NULLIF(current_setting('app.current_tenant_id', TRUE), '')::UUID
  );

-- =============================================================
-- UPDATED_AT AUTO-UPDATE TRIGGER
-- =============================================================
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER set_tenants_updated_at
  BEFORE UPDATE ON tenants
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER set_users_updated_at
  BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER set_resources_updated_at
  BEFORE UPDATE ON resources
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- =============================================================
-- SEED: superadmin bypass role (bypasses RLS for system ops)
-- =============================================================
-- Application connects as saas_user which has RLS enforced.
-- A superadmin role would use BYPASSRLS — not provisioned here
-- for security. System operations use SET LOCAL per-request.
