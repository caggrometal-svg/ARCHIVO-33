export const DIRECTO33_ALLOWED_TRANSITIONS = Object.freeze({
  received: Object.freeze(["generated", "failed"]),
  generated: Object.freeze(["sent", "not_played", "failed"]),
  sent: Object.freeze(["played", "not_played", "failed"]),
  played: Object.freeze([]),
  not_played: Object.freeze([]),
  failed: Object.freeze([])
});

export function isDirecto33TransitionAllowed(fromStatus, toStatus) {
  return (DIRECTO33_ALLOWED_TRANSITIONS[fromStatus] || []).includes(toStatus);
}

import pg from "pg";

const { Pool } = pg;

export class CentinelaStore {
  constructor(connectionString = process.env.CENTINELA_DATABASE_URL, { PoolClass = Pool } = {}) {
    if (!connectionString) throw new Error("CENTINELA_DATABASE_URL_REQUIRED");
    const connectionUrl = new URL(connectionString);
    this.schema = String(process.env.CENTINELA_SCHEMA || "public");
    if (!/^[a-z_][a-z0-9_]{0,62}$/.test(this.schema)) throw new Error("CENTINELA_SCHEMA_INVALID");
    if (this.schema !== "public") {
      const existingOptions = connectionUrl.searchParams.get("options") || "";
      connectionUrl.searchParams.set("options", (existingOptions + " -c search_path=" + this.schema + ",public").trim());
    }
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
    if (this.schema !== "public") {
      await this.pool.query('CREATE SCHEMA IF NOT EXISTS "' + this.schema + '"');
    }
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
        interaction_id UUID PRIMARY KEY,
        received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        generated_at TIMESTAMPTZ,
        sent_at TIMESTAMPTZ,
        played_at TIMESTAMPTZ,
        username TEXT NOT NULL DEFAULT 'Anónimo',
        event_type TEXT NOT NULL,
        question TEXT NOT NULL,
        answer TEXT,
        sources JSONB NOT NULL DEFAULT '[]'::jsonb,
        status TEXT NOT NULL DEFAULT 'received'
          CHECK (status IN ('received','generated','sent','played','not_played','failed')),
        error_code TEXT,
        socket_id TEXT,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await this.pool.query("CREATE INDEX IF NOT EXISTS directo33_interactions_received_idx ON directo33_interactions (received_at DESC, interaction_id)");
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS directo33_interaction_events (
        id BIGSERIAL PRIMARY KEY,
        interaction_id UUID NOT NULL REFERENCES directo33_interactions(interaction_id) ON DELETE CASCADE,
        occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        from_status TEXT,
        to_status TEXT NOT NULL CHECK (to_status IN ('received','generated','sent','played','not_played','failed')),
        detail JSONB NOT NULL DEFAULT '{}'::jsonb
      )
    `);
    await this.pool.query("CREATE INDEX IF NOT EXISTS directo33_interaction_events_idx ON directo33_interaction_events (interaction_id, occurred_at ASC, id ASC)");
    await this.ping();
    this.ready = true;
    return true;
  }


  async createInteraction(entry) {
    if (!this.ready) throw new Error("CENTINELA_STORE_NOT_READY");
    const id = String(entry.interactionId || "");
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await client.query(`
        INSERT INTO directo33_interactions
          (interaction_id, username, event_type, question, status, socket_id)
        VALUES ($1,$2,$3,$4,'received',$5)
        ON CONFLICT (interaction_id) DO NOTHING
        RETURNING interaction_id
      `, [id, String(entry.username || "Anónimo").slice(0,80), String(entry.eventType || "chat").slice(0,30),
        String(entry.question || "").slice(0,1200), entry.socketId || null]);
      if (result.rowCount) {
        await client.query(
          "INSERT INTO directo33_interaction_events (interaction_id, from_status, to_status, detail) VALUES ($1,NULL,'received',$2::jsonb)",
          [id, JSON.stringify({ source: "queue" })]
        );
      }
      await client.query("COMMIT");
      return result.rows[0] || { interaction_id: id, duplicate: true };
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch {}
      throw error;
    } finally { client.release(); }
  }

  async updateInteraction(interactionId, nextStatus, patch = {}) {
    if (!this.ready) throw new Error("CENTINELA_STORE_NOT_READY");
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const found = await client.query("SELECT status, error_code FROM directo33_interactions WHERE interaction_id=$1 FOR UPDATE", [interactionId]);
      if (!found.rowCount) throw new Error("DIRECTO33_INTERACTION_NOT_FOUND");
      const previous = found.rows[0].status;
      if (previous === nextStatus) {
        await client.query("COMMIT");
        return { interactionId, status: previous, duplicate: true };
      }
      if (!isDirecto33TransitionAllowed(previous, nextStatus)) throw new Error("DIRECTO33_INVALID_TRANSITION:" + previous + "->" + nextStatus);
      const errorCode = patch.errorCode ? String(patch.errorCode).slice(0,80) : found.rows[0].error_code;
      await client.query(`
        UPDATE directo33_interactions SET
          status=$2,
          generated_at=CASE WHEN $2='generated' THEN NOW() ELSE generated_at END,
          sent_at=CASE WHEN $2='sent' THEN NOW() ELSE sent_at END,
          played_at=CASE WHEN $2='played' THEN NOW() ELSE played_at END,
          answer=COALESCE($3,answer),
          sources=COALESCE($4::jsonb,sources),
          socket_id=COALESCE($5,socket_id),
          error_code=$6,
          updated_at=NOW()
        WHERE interaction_id=$1
      `, [interactionId, nextStatus, patch.answer == null ? null : String(patch.answer).slice(0,2000),
        patch.sources == null ? null : JSON.stringify(patch.sources), patch.socketId || null, errorCode || null]);
      await client.query(
        "INSERT INTO directo33_interaction_events (interaction_id,from_status,to_status,detail) VALUES ($1,$2,$3,$4::jsonb)",
        [interactionId, previous, nextStatus, JSON.stringify({ errorCode: errorCode || null, reason: patch.reason || null })]
      );
      await client.query("COMMIT");
      return { interactionId, status: nextStatus };
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch {}
      throw error;
    } finally { client.release(); }
  }

  async getInteractionHistory({ limit = 50, offset = 0 } = {}) {
    if (!this.ready) throw new Error("CENTINELA_STORE_NOT_READY");
    const safeLimit = Math.max(1, Math.min(100, Math.trunc(Number(limit) || 50)));
    const safeOffset = Math.max(0, Math.min(1000000, Math.trunc(Number(offset) || 0)));
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      const rows = await client.query(`
        SELECT i.*, COALESCE(jsonb_agg(jsonb_build_object(
          'at',e.occurred_at,'from',e.from_status,'to',e.to_status,'detail',e.detail
        ) ORDER BY e.occurred_at,e.id) FILTER (WHERE e.id IS NOT NULL),'[]'::jsonb) AS timeline
        FROM directo33_interactions i
        LEFT JOIN directo33_interaction_events e USING (interaction_id)
        GROUP BY i.interaction_id
        ORDER BY i.received_at DESC, i.interaction_id DESC
        LIMIT $1 OFFSET $2
      `, [safeLimit, safeOffset]);
      const count = await client.query("SELECT COUNT(*)::bigint AS total FROM directo33_interactions");
      await client.query("COMMIT");
      const total = Number(count.rows[0].total);
      return {
        items: rows.rows.map(row => ({ ...row, sources: row.sources || [], timeline: row.timeline || [] })),
        pagination: { limit: safeLimit, offset: safeOffset, total, hasMore: safeOffset + rows.rowCount < total }
      };
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch {}
      throw error;
    } finally { client.release(); }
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
