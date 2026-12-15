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
