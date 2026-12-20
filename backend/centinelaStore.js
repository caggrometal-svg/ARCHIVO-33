import pg from "pg";

const { Pool } = pg;

export class CentinelaStore {
  constructor(connectionString = process.env.CENTINELA_DATABASE_URL, { PoolClass = Pool } = {}) {
    if (!connectionString) throw new Error("CENTINELA_DATABASE_URL_REQUIRED");
    const connectionUrl = new URL(connectionString);
    connectionUrl.searchParams.set("sslmode", "verify-full");
    connectionUrl.searchParams.set("application_name", "centinela33");
    this.connectionString = connectionUrl.toString();
    this.PoolClass = PoolClass;
    this.pool = this.createPool();
    this.ready = false;
  }

  createPool() {
    return new this.PoolClass({
      connectionString: this.connectionString,
      max: 3,
      connectionTimeoutMillis: 5000,
      idleTimeoutMillis: 10000,
      statement_timeout: 5000,
      query_timeout: 7000
    });
  }

  async initialize() {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS centinela_events (
        id BIGSERIAL PRIMARY KEY,
        occurred_at TIMESTAMPTZ NOT NULL,
        level TEXT NOT NULL CHECK (level IN ('info','warning','critical')),
        component TEXT NOT NULL,
        event_type TEXT NOT NULL,
        detail JSONB NOT NULL DEFAULT '{}'::jsonb
      )
    `);
    await this.pool.query("CREATE INDEX IF NOT EXISTS centinela_events_occurred_at_idx ON centinela_events (occurred_at DESC)");
    await this.pool.query("CREATE INDEX IF NOT EXISTS centinela_events_component_idx ON centinela_events (component, occurred_at DESC)");
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS directo33_interactions (
        id BIGSERIAL PRIMARY KEY,
        occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        question TEXT NOT NULL,
        answer TEXT NOT NULL,
        sources JSONB NOT NULL DEFAULT '[]'::jsonb,
        research JSONB NOT NULL DEFAULT '{}'::jsonb
      )
    `);
    await this.pool.query("CREATE INDEX IF NOT EXISTS directo33_interactions_occurred_at_idx ON directo33_interactions (occurred_at DESC)");
    await this.ping();
    this.ready = true;
    return true;
  }

  async ping() {
    const result = await this.pool.query("SELECT 1 AS ok");
    return result.rows?.[0]?.ok === 1;
  }

  async writeEvent(event) {
    if (!this.ready) throw new Error("CENTINELA_STORE_NOT_READY");
    await this.pool.query(
      "INSERT INTO centinela_events (occurred_at, level, component, event_type, detail) VALUES ($1,$2,$3,$4,$5::jsonb)",
      [event.at, event.level, event.component, event.type, JSON.stringify(event.detail || {})]
    );
  }

  async recentEvents(limit = 100) {
    const safeLimit = Math.max(1, Math.min(1000, Number(limit) || 100));
    const result = await this.pool.query(
      "SELECT id, occurred_at, level, component, event_type, detail FROM centinela_events ORDER BY occurred_at DESC LIMIT $1",
      [safeLimit]
    );
    return result.rows.map(row => ({
      id: row.id,
      at: row.occurred_at,
      level: row.level,
      component: row.component,
      type: row.event_type,
      detail: row.detail
    }));
  }

  async recordDirecto33Interaction({ question, answer, sources = [], research = {}, occurredAt = new Date() }) {
    if (!this.ready) throw new Error("CENTINELA_STORE_NOT_READY");
    await this.pool.query(
      "INSERT INTO directo33_interactions (occurred_at, question, answer, sources, research) VALUES ($1,$2,$3,$4::jsonb,$5::jsonb)",
      [occurredAt, String(question), String(answer), JSON.stringify(Array.isArray(sources) ? sources : []), JSON.stringify(research && typeof research === "object" ? research : {})]
    );
  }

  async recentDirecto33Interactions(limit = 50) {
    if (!this.ready) throw new Error("CENTINELA_STORE_NOT_READY");
    const safeLimit = Math.max(1, Math.min(200, Number(limit) || 50));
    const result = await this.pool.query(
      "SELECT id, occurred_at, question, answer, sources, research FROM directo33_interactions ORDER BY occurred_at DESC, id DESC LIMIT $1",
      [safeLimit]
    );
    return result.rows.map(row => ({
      id: row.id,
      at: row.occurred_at,
      question: row.question,
      answer: row.answer,
      sources: row.sources || [],
      research: row.research || {}
    }));
  }

  async summary(retentionDays = 30) {
    const days = Math.max(7, Math.min(90, Number(retentionDays) || 30));
    const result = await this.pool.query(`
      SELECT
        COUNT(*) FILTER (WHERE event_type IN ('request_completed','request_failed')) AS requests,
        COUNT(*) FILTER (WHERE event_type = 'request_completed') AS succeeded,
        COUNT(*) FILTER (WHERE event_type = 'request_failed') AS failed,
        COUNT(*) FILTER (WHERE event_type = 'request_completed' AND COALESCE(NULLIF(detail->>'sourceCount','')::int,0) > 0) AS with_sources,
        COUNT(*) FILTER (WHERE event_type = 'request_completed' AND detail->>'queryType' = 'chat' AND COALESCE(NULLIF(detail->>'sourceCount','')::int,0) = 0) AS without_sources,
        COUNT(*) FILTER (WHERE event_type = 'request_completed' AND detail->>'torStatus' = 'verified') AS tor_verified,
        COUNT(*) FILTER (WHERE event_type = 'request_completed' AND detail->>'torStatus' = 'unavailable') AS tor_unavailable,
        COUNT(*) FILTER (WHERE event_type = 'request_completed' AND detail->>'torStatus' = 'blocked') AS tor_blocked,
        MAX(occurred_at) FILTER (WHERE event_type IN ('request_completed','request_failed')) AS last_request_at,
        (SELECT detail->>'durationMs' FROM centinela_events
          WHERE event_type IN ('request_completed','request_failed')
          ORDER BY occurred_at DESC LIMIT 1) AS last_duration_ms
      FROM centinela_events
      WHERE occurred_at >= now() - ($1::text || ' days')::interval
    `, [String(days)]);
    return result.rows?.[0] || {};
  }

  async prune(retentionDays = 30) {
    const days = Math.max(7, Math.min(90, Number(retentionDays) || 30));
    const result = await this.pool.query(
      "DELETE FROM centinela_events WHERE occurred_at < now() - ($1::text || ' days')::interval",
      [String(days)]
    );
    return result.rowCount || 0;
  }

  async reconnect() {
    this.ready = false;
    const oldPool = this.pool;
    this.pool = this.createPool();
    try { await oldPool.end(); } catch {}
    return this.initialize();
  }

  async close() {
    this.ready = false;
    await this.pool.end();
  }
}
