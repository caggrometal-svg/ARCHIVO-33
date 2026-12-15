import test from "node:test";
import assert from "node:assert/strict";
import { IncidentRepository } from "./incidentRepository.js";

test("degrades explicitly when DATABASE_URL is absent", async () => {
  const repository = new IncidentRepository({ connectionString: "" });
  assert.equal(await repository.initialize(), false);
  assert.equal(repository.persistent, false);
  assert.deepEqual(await repository.listIncidents(), []);
});

test("creates the schema and writes/reads incidents through PostgreSQL adapter", async () => {
  const calls = [];
  const pool = {
    async query(sql, values = []) {
      calls.push({ sql, values });
      if (sql.includes("INSERT INTO sentinel_incidents")) return { rows: [{ id: "1", severity: values[0] }] };
      if (sql.includes("SELECT * FROM sentinel_incidents")) return { rows: [{ id: "1", severity: "warning" }] };
      return { rows: [] };
    },
    async end() {}
  };
  const repository = new IncidentRepository({ connectionString: "postgres://test", pool });
  assert.equal(await repository.initialize(), true);
  const saved = await repository.recordIncident({
    severity: "warning", component: "tiktok", incident_type: "disconnect",
    cause: "connection_lost", recovery_action: "reconnect", recovery_result: "started",
    metadata: { attempt: 1 }
  });
  assert.equal(saved.id, "1");
  const history = await repository.listIncidents({ limit: 10 });
  assert.equal(history.length, 1);
  assert.match(calls[0].sql, /CREATE TABLE IF NOT EXISTS sentinel_incidents/);
  assert.match(calls[1].sql, /INSERT INTO sentinel_incidents/);
  assert.deepEqual(calls[1].values[7], JSON.stringify({ attempt: 1 }));
  assert.match(calls[2].sql, /ORDER BY created_at DESC/);
});
