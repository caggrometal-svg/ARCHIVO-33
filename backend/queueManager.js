export class QueueManager {
  constructor(io, { maxSize = 15 } = {}) {
    this.io = io;
    this.maxSize = maxSize;
    this.items = [];
    this.busy = false;
  }

  priority(type, text = "") {
    if (type === "gift") return 3;
    if (type === "chat" && /[?¿]|qué|que|por qué|como|cómo|quién|quien|dónde|donde|verdad|ovni|misterio/i.test(text)) return 2;
    if (type === "chat") return 1;
    if (type === "follow") return 0;
    return 1;
  }

  enqueue(item) {
    const entry = { ...item, priority: this.priority(item.type, item.text), createdAt: Date.now() };
    if (this.items.length >= this.maxSize) {
      const lowest = this.items.reduce((min, current, index, arr) => current.priority < arr[min].priority ? index : min, 0);
      if (this.items[lowest].priority >= entry.priority) return false;
      this.items.splice(lowest, 1);
    }
    this.items.push(entry);
    this.items.sort((a, b) => b.priority - a.priority || a.createdAt - b.createdAt);
    this.io.emit("queue_update", { length: this.items.length });
    this.process();
    return true;
  }

  async process() {
    if (this.busy || !this.items.length) return;
    this.busy = true;
    const item = this.items.shift();
    this.io.emit("queue_update", { length: this.items.length });
    this.io.emit("incoming_event", item);
    try {
      const response = await item.respond();
      this.io.emit("play_response", { text: response, type: item.type, username: item.username || "Anónimo" });
      await new Promise(resolve => {
        const timeout = setTimeout(resolve, 18000);
        const done = () => { clearTimeout(timeout); resolve(); };
        this.io.once("audio_finished", done);
      });
    } catch (error) {
      console.error("[queue]", error.message);
      this.io.emit("system_message", "No se pudo procesar el evento.");
    } finally {
      this.busy = false;
      setTimeout(() => this.process(), 250);
    }
  }
}
