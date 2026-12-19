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
    this.interactionsReady = false;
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
    this.ready = false;
    this.interactionsReady = false;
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
    try {
      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS centinela_interactions (
          interaction_id TEXT PRIMARY KEY,
          started_at TIMESTAMPTZ NOT NULL,
          completed_at TIMESTAMPTZ,
          status TEXT NOT NULL CHECK (status IN ('started','completed','failed')),
          query_type TEXT NOT NULL,
          query_text TEXT NOT NULL,
          response_text TEXT,
          duration_ms INTEGER,
          provider TEXT,
          model TEXT,
          fallback JSONB,
          sources JSONB NOT NULL DEFAULT '[]'::jsonb,
          research JSONB NOT NULL DEFAULT '{}'::jsonb,
          tor JSONB NOT NULL DEFAULT '{}'::jsonb,
          expediente_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
          error_code TEXT
        )
      `);
      await this.pool.query("CREATE INDEX IF NOT EXISTS centinela_interactions_started_idx ON centinela_interactions (started_at DESC)");
      await this.pool.query("ALTER TABLE centinela_interactions ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'api'");
      await this.pool.query("CREATE INDEX IF NOT EXISTS centinela_interactions_source_started_idx ON centinela_interactions (source, started_at DESC)");
      await this.pool.query("CREATE INDEX IF NOT EXISTS centinela_interactions_status_idx ON centinela_interactions (status, started_at DESC)");
      this.interactionsReady = true;
    } catch (error) {
      this.interactionsReady = false;
      console.warn("[centinela] Historial D33 no disponible; la persistencia de eventos continúa:", String(error?.code || error?.name || "INTERACTION_SCHEMA_UNAVAILABLE"));
    }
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

  async writeInteraction(item) {
    if (!this.ready) throw new Error("CENTINELA_STORE_NOT_READY");
    if (!this.interactionsReady) throw new Error("CENTINELA_INTERACTIONS_NOT_READY");
    await this.pool.query(`
      INSERT INTO centinela_interactions
        (interaction_id, started_at, completed_at, status, query_type, query_text, response_text,
         duration_ms, provider, model, fallback, sources, research, tor, expediente_ids, error_code, source)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12::jsonb,$13::jsonb,$14::jsonb,$15::jsonb,$16,$17)
      ON CONFLICT (interaction_id) DO UPDATE SET
        completed_at=EXCLUDED.completed_at, status=EXCLUDED.status, response_text=EXCLUDED.response_text,
        duration_ms=EXCLUDED.duration_ms, provider=EXCLUDED.provider, model=EXCLUDED.model,
        fallback=EXCLUDED.fallback, sources=EXCLUDED.sources, research=EXCLUDED.research,
        tor=EXCLUDED.tor, expediente_ids=EXCLUDED.expediente_ids, error_code=EXCLUDED.error_code,
        source=EXCLUDED.source
    `, [
      item.interactionId, item.startedAt, item.completedAt || null, item.status, item.queryType,
      item.query, item.response || null, item.durationMs ?? null, item.provider || null, item.model || null,
      JSON.stringify(item.fallback || null), JSON.stringify(item.sources || []), JSON.stringify(item.research || {}),
      JSON.stringify(item.tor || {}), JSON.stringify(item.expedienteIds || []), item.errorCode || null,
      item.source || "api"
    ]);
  }

  async listInteractions({ limit = 30, before = null, status = null, source = null } = {}) {
    if (!this.ready) throw new Error("CENTINELA_STORE_NOT_READY");
    if (!this.interactionsReady) throw new Error("CENTINELA_INTERACTIONS_NOT_READY");
    const safeLimit = Math.max(1, Math.min(100, Number(limit) || 30));
    const result = await this.pool.query(`
      SELECT * FROM centinela_interactions
      WHERE ($1::timestamptz IS NULL OR started_at < $1)
        AND ($2::text IS NULL OR status = $2)
        AND ($3::text IS NULL OR source = $3)
      ORDER BY started_at DESC LIMIT $4
    `, [before, status, source, safeLimit]);
    return result.rows.map(row => this.mapInteraction(row));
  }

  async getInteraction(interactionId) {
    if (!this.ready) throw new Error("CENTINELA_STORE_NOT_READY");
    if (!this.interactionsReady) throw new Error("CENTINELA_INTERACTIONS_NOT_READY");
    const result = await this.pool.query(
      "SELECT * FROM centinela_interactions WHERE interaction_id = $1", [interactionId]
    );
    return result.rows[0] ? this.mapInteraction(result.rows[0]) : null;
  }

  mapInteraction(row) {
    return {
      interactionId: row.interaction_id, startedAt: row.started_at, completedAt: row.completed_at,
      status: row.status, queryType: row.query_type, query: row.query_text, response: row.response_text,
      durationMs: row.duration_ms, provider: row.provider, model: row.model, fallback: row.fallback,
      sources: row.sources, research: row.research, tor: row.tor, expedienteIds: row.expediente_ids,
      errorCode: row.error_code, source: row.source || "api"
    };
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

  async summary(retentionDays = 30) {
    const days = Math.max(7, Math.min(90, Number(retentionDays) || 30));
    const result = await this.pool.query(`
      SELECT
        COUNT(*) FILTER (WHERE event_type IN ('request_completed','request_failed')) AS requests,
        COUNT(*) FILTER (WHERE event_type = 'request_completed') AS succeeded,
        COUNT(*) FILTER (WHERE event_type = 'request_failed') AS failed,
        COUNT(*) FILTER (WHERE event_type = 'request_completed' AND COALESCE(NULLIF(detail->>'sourceCount','')::int,0) > 0) AS with_sources,
        COUNT(*) FILTER (WHERE event_type = 'request_completed' AND detail->>'queryType' = 'chat' AND COALESCE(detail->>'researchAttempted','true') = 'true' AND COALESCE(NULLIF(detail->>'sourceCount','')::int,0) = 0) AS without_sources,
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
    const cutoff = String(days);
    const events = await this.pool.query(
      "DELETE FROM centinela_events WHERE occurred_at < now() - ($1::text || ' days')::interval",
      [cutoff]
    );
    let interactions = 0;
    if (this.interactionsReady) {
      const result = await this.pool.query(
        "DELETE FROM centinela_interactions WHERE started_at < now() - ($1::text || ' days')::interval",
        [cutoff]
      );
      interactions = result.rowCount || 0;
    }
    return { events: events.rowCount || 0, interactions };
  }

  async reconnect() {
    this.ready = false;
    this.interactionsReady = false;
    const oldPool = this.pool;
    this.pool = this.createPool();
    try { await oldPool.end(); } catch {}
    return this.initialize();
  }

  async close() {
    this.ready = false;
    this.interactionsReady = false;
    await this.pool.end();
  }
}
