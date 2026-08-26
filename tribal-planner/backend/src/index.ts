import "./db/schema.js";
import { BrowserManager } from "./browser/manager.js";
import { registerOrchestrator } from "./orchestrator.js";
import { initSender } from "./sender.js";
import { createServer } from "./server.js";
import { PORT } from "./config.js";

async function main() {
  const manager = new BrowserManager();
  initSender(manager);
  registerOrchestrator(manager);

  const app = createServer(manager);
  app.listen(PORT, () => {
    console.log(`[server] http://localhost:${PORT}`);
  });

  manager.onStatusChange((status, world) => {
    console.log(`[cdp] ${status}${world ? ` (${world})` : ""}`);
  });

  // Reuses a Chrome already on the debugging port; launches one only if none
  // is reachable (see BrowserManager.start).
  console.log("[cdp] attaching to Chrome…");
  await manager.start().catch((e) => {
    console.error("[cdp]", (e as Error).message);
    console.error("[cdp] Is the CHROME_PATH correct? Retrying is manual.");
  });

  const shutdown = async () => {
    await manager.stop();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main();
