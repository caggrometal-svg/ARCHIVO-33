export class QueueManager {
  constructor(io, {
    maxSize = 30,
    maxAgeMs = 18000,
    batchWindowMs = 160,
    maxBatch = 4,
    maxReadyResponses = 2,
    audioTimeoutMs = 18000,
    userCooldownMs = 6500,
    speechTurnCooldownMs = 1200
  } = {}) {
    this.io = io;
    this.maxSize = maxSize;
    this.maxAgeMs = maxAgeMs;
    this.batchWindowMs = batchWindowMs;
    this.maxBatch = maxBatch;
    this.maxReadyResponses = maxReadyResponses;
    this.audioTimeoutMs = audioTimeoutMs;
    this.userCooldownMs = userCooldownMs;
    this.speechTurnCooldownMs = speechTurnCooldownMs;
    this.userLastSeen = new Map();
    this.nextAudioAt = 0;
    this.audioCooldownTimer = null;
    this.items = [];
    this.readyResponses = [];
    this.generating = false;
    this.audioClientId = null;
    this.audioReady = false;
    this.audioWaiter = null;
    this.batchTimer = null;
  }

  priority(item) {
    if (item?.type !== "chat") return item?.type === "follow" ? 1 : 0;
    const text = String(item.text || "").normalize("NFKC").toLowerCase();
    const words = text.match(/[\p{L}\p{N}]{3,}/gu) || [];
    let score = Math.min(words.length, 12) * 2;
    if (/[?¿]/u.test(text)) score += 10;
    if (/\b(por qu[eé]|c[oó]mo|cu[aá]ndo|d[oó]nde|qui[eé]n|qu[eé]|cu[aá]l|expl[ií]ca|demuestra|evidencia|fuente|teor[ií]a|hip[oó]tesis|prueba|documento|relaci[oó]n|comparar|opini[oó]n)\b/iu.test(text)) score += 12;
    if (words.length >= 5) score += 5;
    if (words.length <= 2) score -= 8;
    return Math.max(0, score);
  }

  setAudioClient(socketId) {
    if (this.audioClientId && this.audioClientId !== socketId && this.audioWaiter) {
      this.audioWaiter.finish();
    }
    this.audioClientId = socketId;
    this.audioReady = false;
    this.dispatchAudio();
  }

  setAudioReady(socketId, ready) {
    if (this.audioClientId !== socketId) return false;
    this.audioReady = Boolean(ready);
    if (this.audioReady) this.dispatchAudio();
    return true;
  }

  clearAudioClient(socketId) {
    if (this.audioClientId !== socketId) return;
    this.audioClientId = null;
    this.audioReady = false;
    if (this.audioWaiter) this.audioWaiter.finish();
    this.emitQueueSize();
  }

  acknowledgeAudio(socketId) {
    if (!this.audioWaiter || this.audioWaiter.socketId !== socketId) return false;
    this.audioWaiter.finish();
    return true;
  }

  enqueue(item) {
    if (!item || typeof item.respond !== "function") return false;
    const now = Date.now();
    const userKey = String(item.username || "Anónimo").trim().toLowerCase().slice(0, 64);
    const lastSeen = this.userLastSeen.get(userKey) || 0;
    const repeatedUser = item.type === "chat" && now - lastSeen < this.userCooldownMs;
    const entry = {
      ...item,
      priority: Math.max(0, this.priority(item) - (repeatedUser ? 14 : 0)),
      createdAt: now,
      repeatedUser
    };
    if (item.type === "chat") this.userLastSeen.set(userKey, now);
    if (this.userLastSeen.size > 1000) {
      for (const [key, timestamp] of this.userLastSeen) {
        if (now - timestamp > this.userCooldownMs * 4) this.userLastSeen.delete(key);
      }
    }

    this.pruneExpired();
    if (this.items.length >= this.maxSize) {
      let lowestIndex = 0;
      for (let index = 1; index < this.items.length; index += 1) {
        if (this.items[index].priority < this.items[lowestIndex].priority) lowestIndex = index;
      }
      if (this.items[lowestIndex].priority >= entry.priority) {
        this.io?.emit?.("queue_rejected", { type: item.type, reason: "queue_full_low_priority" });
        return false;
      }
      this.items.splice(lowestIndex, 1);
    }

    this.items.push(entry);
    this.sortQueue();
    if (item.type === "chat") this.io?.emit?.("analysis_started", { username: item.username || "Anónimo", text: String(item.text || "").slice(0, 300) });
    this.emitQueueSize();
    this.scheduleProcess();
    return true;
  }

  pruneExpired() {
    const cutoff = Date.now() - this.maxAgeMs;
    const before = this.items.length;
    this.items = this.items.filter(item => item.createdAt >= cutoff);
    const discarded = before - this.items.length;
    if (discarded) this.io?.emit?.("queue_discarded", { count: discarded, reason: "stale" });
  }

  sortQueue() {
    this.items.sort((a, b) => b.priority - a.priority || a.createdAt - b.createdAt);
  }

  emitQueueSize() {
    this.io?.emit?.("queue_update", {
      length: this.items.length + this.readyResponses.length,
      processing: this.generating || Boolean(this.audioWaiter),
      generating: this.generating,
      speaking: Boolean(this.audioWaiter)
    });
  }

  scheduleProcess() {
    if (this.generating || this.batchTimer || !this.items.length) return;
    this.batchTimer = setTimeout(() => {
      this.batchTimer = null;
      void this.process();
    }, this.batchWindowMs);
    this.batchTimer.unref?.();
  }

  takeBatch() {
    this.pruneExpired();
    this.sortQueue();
    const first = this.items.shift();
    if (!first) return [];
    if (first.type !== "chat") return [first];

    const batch = [first];
    for (let index = 0; index < this.items.length && batch.length < this.maxBatch;) {
      const candidate = this.items[index];
      if (candidate.type === "chat" && Date.now() - candidate.createdAt <= this.maxAgeMs) {
        batch.push(candidate);
        this.items.splice(index, 1);
      } else {
        index += 1;
      }
    }
    return batch;
  }

  buildBatchRequest(batch) {
    if (batch.length === 1) return batch[0];
    const messages = batch.map(item => ({
      username: String(item.username || "Anónimo").slice(0, 48),
      text: String(item.text || "").slice(0, 500)
    }));
    const text = messages.map(message => "@" + message.username + ": " + message.text).join("\n").slice(0, 1400);
    return {
      ...batch[0],
      text,
      username: messages.map(message => message.username).filter((name, index, all) => all.indexOf(name) === index).join(", ").slice(0, 120),
      batchSize: batch.length,
      messages
    };
  }

  async process() {
    if (this.generating || !this.items.length) return;
    this.generating = true;
    const batch = this.takeBatch();
    if (!batch.length) {
      this.generating = false;
      this.emitQueueSize();
      return;
    }
    const request = this.buildBatchRequest(batch);
    this.emitQueueSize();

    try {
      this.io?.emit?.("generation_started", { batchSize: batch.length, username: request.username || "Anónimo" });
      const response = await batch[0].respond(request);
      const text = typeof response === "string" ? response : String(response?.text || "");
      this.io?.emit?.("generation_complete", { batchSize: batch.length });
      if (text) {
        this.io?.emit?.("incoming_event", {
          type: request.type,
          text: request.text,
          username: request.username || "Anónimo",
          batchSize: batch.length
        });
        this.readyResponses.push({
          text,
          type: request.type,
          username: request.username || "Anónimo",
          createdAt: Date.now()
        });
        while (this.readyResponses.length > this.maxReadyResponses) this.readyResponses.shift();
      }
    } catch (error) {
      this.io?.emit?.("generation_complete", { batchSize: batch.length, error: true });
      console.error("[queue] Error generando respuesta:", error?.message || error);
      this.io?.emit?.("system_message", "El evento quedó registrado, pero no se pudo generar la respuesta.");
    } finally {
      this.generating = false;
      this.emitQueueSize();
      this.dispatchAudio();
      if (this.items.length) this.scheduleProcess();
    }
  }

  dispatchAudio() {
    if (this.audioWaiter || !this.readyResponses.length) return;
    const cooldownRemaining = this.nextAudioAt - Date.now();
    if (cooldownRemaining > 0) {
      if (!this.audioCooldownTimer) {
        this.audioCooldownTimer = setTimeout(() => {
          this.audioCooldownTimer = null;
          this.dispatchAudio();
        }, cooldownRemaining);
        this.audioCooldownTimer.unref?.();
      }
      return;
    }
    const clientId = this.audioClientId;
    if (!clientId || !this.audioReady) {
      this.io?.emit?.("response_waiting_for_audio", { count: this.readyResponses.length });
      return;
    }

    const cutoff = Date.now() - this.maxAgeMs;
    const freshResponses = this.readyResponses.filter(item => item.createdAt >= cutoff);
    const expiredResponses = this.readyResponses.length - freshResponses.length;
    this.readyResponses = freshResponses;
    if (expiredResponses) this.io?.emit?.("queue_discarded", { count: expiredResponses, reason: "stale_response" });
    if (!this.readyResponses.length) return;

    const response = this.readyResponses.shift();
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (this.audioWaiter?.finish === finish) this.audioWaiter = null;
      this.nextAudioAt = Date.now() + this.speechTurnCooldownMs;
      this.emitQueueSize();
      queueMicrotask(() => this.dispatchAudio());
    };
    const timeout = setTimeout(finish, this.audioTimeoutMs);
    timeout.unref?.();
    this.audioWaiter = { socketId: clientId, finish };

    try {
      this.io.to(clientId).emit("play_response", {
        text: response.text,
        type: response.type,
        username: response.username
      });
    } catch (error) {
      console.warn("[queue] No se pudo enviar audio:", error?.message || error);
      finish();
    }
    this.emitQueueSize();
  }
}
