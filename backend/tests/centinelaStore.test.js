import test from "node:test";
import assert from "node:assert/strict";
import { CentinelaStore } from "../centinelaStore.js";

test("CentinelaStore reconnects after a simulated PostgreSQL outage", async () => {
  class FakePool {
    static instances = [];
    constructor() {
      this.calls = 0;
      this.ended = false;
      this.fail = FakePool.instances.length === 0;
      FakePool.instances.push(this);
    }
    async query() {
      this.calls += 1;
      if (this.fail) throw Object.assign(new Error("simulated connection loss"), { code: "ECONNRESET" });
      return { rows: [{ ok: 1 }], rowCount: 0 };
    }
    async end() { this.ended = true; }
  }

  const store = new CentinelaStore("postgres://test:test@localhost:5432/archivo33", { PoolClass: FakePool });
  try {
    await assert.rejects(store.initialize(), /simulated connection loss/);
    assert.equal(store.ready, false);
    assert.equal(FakePool.instances.length, 1);

    await store.reconnect();
    assert.equal(FakePool.instances.length, 2);
    assert.equal(FakePool.instances[0].ended, true);
    assert.equal(store.ready, true);
    assert.equal(await store.ping(), true);
  } finally {
    await store.close();
  }
});


test("CentinelaStore persists and retrieves Directo33 web interactions", async () => {
  class HistoryPool {
    static instances = [];
    constructor() { this.calls = []; HistoryPool.instances.push(this); }
    async query(sql, params = []) {
      this.calls.push({ sql, params });
      if (sql.includes("SELECT 1 AS ok")) return { rows: [{ ok: 1 }], rowCount: 0 };
      if (sql.includes("SELECT id, occurred_at, question, answer, sources, research")) {
        return { rows: [{
          id: 7, occurred_at: new Date("2026-12-19T00:00:00.000Z"),
          question: "¿Qué es Directo33?", answer: "Es el asistente de ARCHIVO 33.",
          sources: [], research: {}
        }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    }
    async end() {}
  }

  const store = new CentinelaStore("postgres://test:test@localhost:5432/archivo33", { PoolClass: HistoryPool });
  try {
    await store.initialize();
    await store.recordDirecto33Interaction({
      question: "¿Qué es Directo33?",
      answer: "Es el asistente de ARCHIVO 33."
    });
    const interactions = await store.recentDirecto33Interactions(10);
    assert.equal(interactions.length, 1);
    assert.equal(interactions[0].question, "¿Qué es Directo33?");
    assert.equal(interactions[0].answer, "Es el asistente de ARCHIVO 33.");
    assert.ok(HistoryPool.instances[0].calls.some(call => call.sql.includes("CREATE TABLE IF NOT EXISTS directo33_interactions")));
    assert.ok(HistoryPool.instances[0].calls.some(call => call.sql.includes("INSERT INTO directo33_interactions")));
  } finally {
    await store.close();
  }
});
