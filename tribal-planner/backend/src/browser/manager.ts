import { spawn, type ChildProcess } from "node:child_process";
import { chromium, type Browser, type Page } from "playwright-core";
import {
  CDP_PORT,
  CHROME_PATH,
  CHROME_USER_DATA_DIR,
  TW_HOST_RE,
  WORLD_RE,
} from "../config.js";
import type { ConnectionStatus } from "tribal-planner-shared";

export interface NavigationInfo {
  page: Page;
  url: string;
  host: string;
  /** World id derived from host subdomain, e.g. "nl123". */
  world: string;
}

type NavHandler = (info: NavigationInfo) => void | Promise<void>;
type StatusHandler = (status: ConnectionStatus, world: string | null) => void;

/** Per-tab navigation, fired for every main-frame navigation (any host). */
export interface TabNavInfo {
  page: Page;
  url: string;
  /** Stable id for the tab, constant across navigations within that tab. */
  tabId: string;
}
type TabNavHandler = (info: TabNavInfo) => void | Promise<void>;
type TabCloseHandler = (info: { tabId: string }) => void;

function worldFromHost(host: string): string {
  // e.g. nl123.tribalwars.nl -> nl123 ; en115.tribalwars.net -> en115
  return host.split(".")[0] ?? host;
}

export class BrowserManager {
  private proc: ChildProcess | null = null;
  private browser: Browser | null = null;
  private status: ConnectionStatus = "disconnected";
  private activePage: Page | null = null;
  private currentWorld: string | null = null;
  private navHandlers: NavHandler[] = [];
  private statusHandlers: StatusHandler[] = [];
  private tabNavHandlers: TabNavHandler[] = [];
  private tabCloseHandlers: TabCloseHandler[] = [];
  private tabIds = new WeakMap<Page, string>();
  private tabSeq = 0;

  onNavigation(h: NavHandler): void {
    this.navHandlers.push(h);
  }
  onStatusChange(h: StatusHandler): void {
    this.statusHandlers.push(h);
  }
  /** Every main-frame navigation of any tab (any host). */
  onTabNavigation(h: TabNavHandler): void {
    this.tabNavHandlers.push(h);
  }
  /** Fired when a watched tab is closed. */
  onTabClose(h: TabCloseHandler): void {
    this.tabCloseHandlers.push(h);
  }

  private tabIdFor(page: Page): string {
    let id = this.tabIds.get(page);
    if (!id) {
      id = `tab-${++this.tabSeq}`;
      this.tabIds.set(page, id);
    }
    return id;
  }

  getStatus(): ConnectionStatus {
    return this.status;
  }
  getWorld(): string | null {
    return this.currentWorld;
  }
  getActivePage(): Page | null {
    return this.activePage;
  }
  /** All currently-open pages across the connected browser's contexts. */
  getPages(): Page[] {
    if (!this.browser) return [];
    return this.browser.contexts().flatMap((c) => c.pages());
  }
  /** The page for a given tabId (no new id assigned), or null if gone. */
  getPageByTabId(tabId: string): Page | null {
    for (const p of this.getPages()) if (this.tabIds.get(p) === tabId) return p;
    return null;
  }

  private setStatus(status: ConnectionStatus, world = this.currentWorld): void {
    this.status = status;
    this.currentWorld = world;
    for (const h of this.statusHandlers) h(status, world);
  }

  /**
   * Attach over CDP. Reuses a Chrome already listening on the debugging port
   * (so backend restarts under `tsx watch` don't re-open the browser or lose
   * your logged-in session); only launches a fresh one if none is reachable.
   */
  async start(): Promise<void> {
    this.setStatus("connecting");
    if (await this.tryConnect()) {
      console.log("[cdp] reused existing Chrome on the debugging port");
      this.setStatus("connected");
      return;
    }
    this.launchChrome();
    await this.connectWithRetry();
  }

  private async tryConnect(): Promise<boolean> {
    try {
      this.browser = await chromium.connectOverCDP(
        `http://127.0.0.1:${CDP_PORT}`,
      );
      this.attach();
      return true;
    } catch {
      return false;
    }
  }

  private launchChrome(): void {
    const args = [
      `--remote-debugging-port=${CDP_PORT}`,
      `--user-data-dir=${CHROME_USER_DATA_DIR}`,
      "--no-first-run",
      "--no-default-browser-check",
      "about:blank",
    ];
    // Detached so the browser survives backend restarts; the next start()
    // reconnects to it instead of spawning another window.
    this.proc = spawn(CHROME_PATH, args, { stdio: "ignore", detached: true });
    this.proc.unref();
    this.proc.on("error", (err) => {
      console.error(`[cdp] failed to launch Chrome at ${CHROME_PATH}:`, err.message);
      this.proc = null;
    });
  }

  private async connectWithRetry(maxAttempts = 30): Promise<void> {
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (await this.tryConnect()) {
        this.setStatus("connected");
        return;
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    this.setStatus("disconnected");
    throw new Error(
      `Could not connect to Chrome over CDP at port ${CDP_PORT} after ${maxAttempts} attempts.`,
    );
  }

  private attach(): void {
    const browser = this.browser!;
    browser.on("disconnected", () => {
      this.browser = null;
      this.activePage = null;
      this.setStatus("disconnected", null);
    });

    for (const context of browser.contexts()) {
      context.on("page", (page) => this.watchPage(page));
      for (const page of context.pages()) this.watchPage(page);
    }
  }

  private watchPage(page: Page): void {
    const onNav = (url: string) => {
      this.emitTabNavigation(page, url);
      void this.handleNavigation(page, url);
    };
    page.on("framenavigated", (frame) => {
      if (frame === page.mainFrame()) onNav(frame.url());
    });
    page.on("close", () => {
      const tabId = this.tabIds.get(page);
      if (tabId) for (const h of this.tabCloseHandlers) h({ tabId });
    });
    // Catch the current URL of already-open tabs.
    const initial = page.url();
    if (initial && initial !== "about:blank") onNav(initial);
  }

  private emitTabNavigation(page: Page, url: string): void {
    const info: TabNavInfo = { page, url, tabId: this.tabIdFor(page) };
    for (const h of this.tabNavHandlers) {
      try {
        void h(info);
      } catch (err) {
        console.error("[tab nav handler]", (err as Error).message);
      }
    }
  }

  private async handleNavigation(page: Page, rawUrl: string): Promise<void> {
    let host: string;
    try {
      host = new URL(rawUrl).host;
    } catch {
      return;
    }
    if (!TW_HOST_RE.test(host)) return;

    const world = worldFromHost(host);
    // Ignore portal hosts (www, help, …) — only real game worlds carry data.
    if (!WORLD_RE.test(world)) return;
    this.activePage = page;
    if (world !== this.currentWorld) this.setStatus("connected", world);

    const info: NavigationInfo = { page, url: rawUrl, host, world };
    for (const h of this.navHandlers) {
      try {
        await h(info);
      } catch (err) {
        console.error("[nav handler]", (err as Error).message);
      }
    }
  }

  async stop(): Promise<void> {
    // Leave the user's browser running — just drop our CDP connection. The
    // browser was launched detached, so it survives the backend exiting.
    try {
      this.browser?.removeAllListeners();
    } catch {
      /* ignore */
    }
    this.browser = null;
  }
}
