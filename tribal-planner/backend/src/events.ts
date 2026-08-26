import { EventEmitter } from "node:events";
import type { ServerEvent } from "tribal-planner-shared";

/** Process-wide bus for pushing updates to connected SSE clients. */
class EventBus extends EventEmitter {
  emitEvent(event: ServerEvent): void {
    this.emit("event", event);
  }
  onEvent(listener: (event: ServerEvent) => void): () => void {
    this.on("event", listener);
    return () => this.off("event", listener);
  }
}

export const bus = new EventBus();
