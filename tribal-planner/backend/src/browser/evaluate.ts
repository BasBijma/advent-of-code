import type { Page } from "playwright-core";

/**
 * esbuild (used by tsx) wraps functions with a `__name(...)` helper for
 * `keepNames`. Playwright runs `evaluate` callbacks in the page's MAIN world,
 * where that helper is undefined → `ReferenceError: __name is not defined`.
 *
 * To keep our footprint on the game page at an absolute minimum, we define a
 * no-op `__name` ONLY for the duration of each call and remove it immediately
 * afterwards — so once a read completes, the page's globals are exactly as we
 * found them. (Strings, so these helper statements aren't esbuild-wrapped.)
 */
const SETUP =
  "if(typeof globalThis.__name==='undefined'){globalThis.__name=(t)=>t;globalThis.__twTmpName=true;}";
const CLEANUP =
  "if(globalThis.__twTmpName){delete globalThis.__name;delete globalThis.__twTmpName;}";

export async function evaluateSafe<R>(
  page: Page,
  fn: () => R | Promise<R>,
): Promise<R>;
export async function evaluateSafe<R, A>(
  page: Page,
  fn: (arg: A) => R | Promise<R>,
  arg: A,
): Promise<R>;
export async function evaluateSafe<R, A>(
  page: Page,
  fn: (arg?: A) => R | Promise<R>,
  arg?: A,
): Promise<R> {
  const evaluate = page.evaluate.bind(page) as (
    f: unknown,
    a?: unknown,
  ) => Promise<R>;
  await evaluate(SETUP);
  try {
    return arg === undefined ? await evaluate(fn) : await evaluate(fn, arg);
  } finally {
    await evaluate(CLEANUP).catch(() => {});
  }
}
