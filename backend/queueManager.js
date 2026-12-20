export class QueueManager {
  constructor(io, { maxSize = 15, audioTimeoutMs = 18000 } = {}) {
    this.io = io;
    this.maxSize = maxSize;
    this.audioTimeoutMs = audioTimeoutMs;
    this.items = [];
    this.busy = false;
    this.audioClientId = null;
    this.audioWaiter = null;
    this.currentStartedAt = null;
    this.lastCompletedAt = null;
    this.lastErrorAt = null;
    this.lastErrorCode = null;
    this.completedCount = 0;
    this.failedCount = 0;
    this.rejectedCount = 0;
    this.droppedCount = 0;
    this.lastRejectedAt = null;
    this.lastRejectedType = null;
    this.lastDroppedAt = null;
  }

  snapshot() {
    return {
      pending: this.items.length,
      busy: this.busy,
      audioClientConnected: Boolean(this.audioClientId),
      currentStartedAt: this.currentStartedAt ? new Date(this.currentStartedAt).toISOString() : null,
      processingDurationMs: this.currentStartedAt ? Date.now() - this.currentStartedAt : 0,
      lastCompletedAt: this.lastCompletedAt,
      lastErrorAt: this.lastErrorAt,
      lastErrorCode: this.lastErrorCode,
      completed: this.completedCount,
      failed: this.failedCount,
      rejected: this.rejectedCount,
      dropped: this.droppedCount,
      lastRejectedAt: this.lastRejectedAt,
      lastRejectedType: this.lastRejectedType,
      lastDroppedAt: this.lastDroppedAt
    };
  }

  priority(type) {
    return type === "gift" ? 3 : type === "chat" ? 2 : type === "follow" ? 1 : 0;
  }

  setAudioClient(socketId) {
    if (this.audioClientId && this.audioClientId !== socketId && this.audioWaiter) {
      this.audioWaiter.finish(false);
    }
    this.audioClientId = socketId;
  }

  clearAudioClient(socketId) {
    if (this.audioClientId !== socketId) return;
    this.audioClientId = null;
    if (this.audioWaiter) this.audioWaiter.finish(false);
  }

  acknowledgeAudio(socketId) {
    if (!this.audioWaiter || this.audioWaiter.socketId !== socketId) return false;
    this.audioWaiter.finish(true);
    return true;
  }

  enqueue(item) {
    if (!item || typeof item.respond !== "function") return false;
    const entry = { ...item, priority: this.priority(item.type), createdAt: Date.now() };

    if (this.items.length >= this.maxSize) {
      const lowestIndex = this.items.reduce(
        (lowest, current, index, items) =>
          current.priority < items[lowest].priority ? index : lowest,
        0
      );
      if (this.items[lowestIndex].priority >= entry.priority) {
        this.rejectedCount += 1;
        this.lastRejectedAt = new Date().toISOString();
        this.lastRejectedType = String(item.type || "unknown").slice(0, 30);
        this.io.emit("queue_rejected", { type: item.type, reason: "queue_full" });
        return false;
      }
      const [dropped] = this.items.splice(lowestIndex, 1);
      this.droppedCount += 1;
      this.lastDroppedAt = new Date().toISOString();
      this.io.emit("queue_dropped", { type: dropped.type, reason: "higher_priority_event" });
    }

    this.items.push(entry);
    this.sortQueue();
    this.emitQueueSize();
    void this.process();
    return true;
  }

  sortQueue() {
    this.items.sort((a, b) => b.priority - a.priority || a.createdAt - b.createdAt);
  }

  emitQueueSize() {
    this.io.emit("queue_update", { length: this.items.length, processing: this.busy });
  }

  waitForAudio(socketId) {
    return new Promise(resolve => {
      let settled = false;
      let timeout = null;
      const finish = (acknowledged = false) => {
        if (settled) return;
        settled = true;
        if (timeout) clearTimeout(timeout);
        if (this.audioWaiter?.finish === finish) this.audioWaiter = null;
        resolve(acknowledged);
      };
      this.audioWaiter = { socketId, finish };
      timeout = setTimeout(() => finish(false), this.audioTimeoutMs);
    });
  }

  async process() {
    if (this.busy || this.items.length === 0) return;
    this.busy = true;

    const item = this.items.shift();
    this.currentStartedAt = Date.now();
    this.emitQueueSize();

    try {
      const result = item.preparedResponse ?? await item.respond();
      const response = typeof result === "string" ? result : String(result?.text || "Expediente abierto.");
      if (item.type === "chat") {
        console.log("[DIRECTO33_QA] " + JSON.stringify({
          event: "directo33_interaction",
          at: new Date().toISOString(),
          channel: "socket_queue",
          username: String(item.username || "Anónimo").slice(0, 80),
          question: String(item.text || "").slice(0, 1200),
          answer: String(response || "").slice(0, 4000)
        }));
      }
      const sources = Array.isArray(result?.sources) ? result.sources : [];
      const research = result?.research || { attempted: false, sourceCount: sources.length, providers: [...new Set(sources.map(source => source.provider || source.source).filter(Boolean))] };

      // Si llegó un evento de mayor prioridad durante la generación,
      // se conserva la respuesta y se reordena antes de anunciarla o reproducirla.
      if (this.items.some(pending => pending.priority > item.priority)) {
        item.preparedResponse = result;
        this.items.push(item);
        this.sortQueue();
        return;
      }

      this.io.emit("incoming_event", {
        type: item.type,
        text: item.text,
        username: item.username || "Anónimo",
        sources,
        research
      });

      const clientId = this.audioClientId;
      if (!clientId) {
        this.completedCount += 1;
        this.lastCompletedAt = new Date().toISOString();
        this.io.emit("system_message", "Respuesta lista; no hay navegador conectado para reproducir audio.");
        return;
      }

      const confirmation = this.waitForAudio(clientId);
      this.io.to(clientId).emit("play_response", {
        text: String(response || "Expediente abierto. No hay una conclusión verificada."),
        type: item.type,
        username: item.username || "Anónimo",
        sources,
        research
      });
      const acknowledged = await confirmation;
      if (acknowledged) {
        this.completedCount += 1;
        this.lastCompletedAt = new Date().toISOString();
      } else {
        this.failedCount += 1;
        this.lastErrorAt = new Date().toISOString();
        this.lastErrorCode = "AUDIO_ACK_TIMEOUT";
        this.io.emit("system_message", "La respuesta se generó, pero el audio no confirmó su reproducción.");
      }
    } catch (error) {
      this.failedCount += 1;
      this.lastErrorAt = new Date().toISOString();
      this.lastErrorCode = String(error?.code || error?.name || "QUEUE_PROCESSING_ERROR").slice(0, 60);
      console.error("[queue] Error procesando evento:", error?.message || error);
      this.io.emit("system_message", "Evento registrado. La respuesta automática no estuvo disponible.");
    } finally {
      this.busy = false;
      this.currentStartedAt = null;
      this.emitQueueSize();
      if (this.items.length) queueMicrotask(() => void this.process());
    }
  }
}
