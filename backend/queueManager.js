export class QueueManager {
  constructor(io, { maxSize = 15, audioTimeoutMs = 18000 } = {}) {
    this.io = io;
    this.maxSize = maxSize;
    this.audioTimeoutMs = audioTimeoutMs;
    this.items = [];
    this.busy = false;
    this.lastAudioFinishedAt = 0;
  }

  // Orden estable solicitado: gift -> chat -> follow.
  priority(type) {
    if (type === "gift") return 3;
    if (type === "chat") return 2;
    if (type === "follow") return 1;
    return 0;
  }

  enqueue(item) {
    if (!item || typeof item.respond !== "function") return false;
    const entry = {
      ...item,
      priority: this.priority(item.type),
      createdAt: Date.now()
    };

    if (this.items.length >= this.maxSize) {
      const lowestIndex = this.items.reduce(
        (lowest, current, index, items) =>
          current.priority < items[lowest].priority ? index : lowest,
        0
      );
      if (this.items[lowestIndex].priority >= entry.priority) {
        this.io.emit("queue_rejected", { type: item.type, reason: "queue_full" });
        return false;
      }
      this.items.splice(lowestIndex, 1);
    }

    this.items.push(entry);
    this.items.sort((a, b) => b.priority - a.priority || a.createdAt - b.createdAt);
    this.emitQueueSize();
    void this.process();
    return true;
  }

  emitQueueSize() {
    this.io.emit("queue_update", { length: this.items.length, processing: this.busy });
  }

  waitForAudio() {
    return new Promise(resolve => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        this.io.off("audio_finished", finish);
        resolve();
      };
      const timeout = setTimeout(finish, this.audioTimeoutMs);
      this.io.once("audio_finished", finish);
    });
  }

  async process() {
    if (this.busy || this.items.length === 0) return;
    this.busy = true;

    const item = this.items.shift();
    this.emitQueueSize();
    this.io.emit("incoming_event", {
      type: item.type,
      text: item.text,
      username: item.username || "Anónimo"
    });

    try {
      const response = await item.respond();
      // Registrar el listener antes de emitir para no perder una confirmación rápida.
      const audioConfirmation = this.waitForAudio();
      this.io.emit("play_response", {
        text: String(response || "Expediente abierto. No hay una conclusión verificada."),
        type: item.type,
        username: item.username || "Anónimo"
      });
      // No se procesa el siguiente evento hasta recibir audio_finished o agotar timeout.
      await audioConfirmation;
    } catch (error) {
      console.error("[queue] Error procesando evento:", error?.message || error);
      this.io.emit("system_message", "Evento registrado. La respuesta automática no estuvo disponible.");
    } finally {
      this.busy = false;
      this.emitQueueSize();
      setTimeout(() => void this.process(), 150);
    }
  }
}
