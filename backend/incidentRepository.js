import pg from "pg";

const { Pool } = pg;
const CREATE_TABLE = `
CREATE TABLE IF NOT EXISTS sentinel_incidents (
  id BIGSERIAL PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  severity TEXT NOT NULL CHECK (severity IN ('info','warning','critical')),
  component TEXT NOT NULL,
  incident_type TEXT NOT NULL,
  cause TEXT NOT NULL,
  recovery_action TEXT,
  recovery_result TEXT,
  resolved_at TIMESTAMPTZ,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS sentinel_incidents_created_at_idx
  ON sentinel_incidents (created_at DESC);
`;

export class IncidentRepository {
  constructor({ connectionString = process.env.DATABASE_URL, pool = null } = {}) {
    this.connectionString = String(connectionString || "").trim();
    this.pool = pool;
    this.persistent = false;
    this.lastError = null;
  }

  async initialize() {
    if (!this.connectionString && !this.pool) {
      this.persistent = false;
      this.lastError = "DATABASE_URL_NOT_CONFIGURED";
      return false;
    }
    if (!this.pool) {
      this.pool = new Pool({
        connectionString: this.connectionString,
        connectionTimeoutMillis: 4000,
        idleTimeoutMillis: 30000,
        max: 3,
        ssl: process.env.PGSSLMODE === "disable" ? false : { rejectUnauthorized: false }
      });
    }
    try {
      await this.pool.query(CREATE_TABLE);
      this.persistent = true;
      this.lastError = null;
      return true;
    } catch (error) {
      this.persistent = false;
      this.lastError = String(error?.code || error?.name || "DATABASE_UNAVAILABLE").slice(0, 80);
      try { await this.pool.end(); } catch {}
      this.pool = null;
      return false;
    }
  }

  async recordIncident(incident = {}) {
    if (!this.persistent || !this.pool) return null;
    const values = [
      String(incident.severity || "warning"),
      String(incident.component || "unknown").slice(0, 80),
      String(incident.incident_type || "unknown").slice(0, 100),
      String(incident.cause || "unspecified").slice(0, 1000),
      incident.recovery_action ? String(incident.recovery_action).slice(0, 160) : null,
      incident.recovery_result ? String(incident.recovery_result).slice(0, 500) : null,
      incident.resolved_at || null,
      JSON.stringify(incident.metadata || {})
    ];
    const result = await this.pool.query(
      `INSERT INTO sentinel_incidents
       (severity, component, incident_type, cause, recovery_action, recovery_result, resolved_at, metadata)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb) RETURNING *`,
      values
    );
    return result.rows?.[0] || null;
  }

  async listIncidents({ limit = 50 } = {}) {
    if (!this.persistent || !this.pool) return [];
    const safeLimit = Math.max(1, Math.min(100, Number(limit) || 50));
    const result = await this.pool.query(
      "SELECT * FROM sentinel_incidents ORDER BY created_at DESC LIMIT $1",
      [safeLimit]
    );
    return result.rows || [];
  }

  async close() {
    if (this.pool) await this.pool.end();
    this.pool = null;
    this.persistent = false;
  }
}
