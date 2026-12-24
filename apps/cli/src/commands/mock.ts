import { checkMockStore, loadMockStore, startMockServer } from "@rift/runner-api";
import { resolve } from "node:path";
import { parseOptions } from "../lib/options.js";

/** Phase 4 mock record/replay/check (RFC §13.3). record/replay serve until
 *  interrupted; stale request contracts fail explicitly, never silently. */
export async function cmdMock(args: string[]): Promise<number> {
  const [sub, ...rest] = args;
  const { flags } = parseOptions(rest);
  const store = flags.store;
  if (!store) { console.error("✗ rift mock: --store <file> is required"); return 1; }
  if (sub === "check") {
    const loaded = loadMockStore(store);
    const result = checkMockStore(loaded);
    for (const problem of result.problems) console.log(`✗ ${problem}`);
    console.log(result.ok
      ? `✓ mock check PASSED: ${loaded.entries.length} entr${loaded.entries.length === 1 ? "y" : "ies"} in ${store}, hashes match request contracts`
      : `✗ mock check FAILED: store is stale; re-record (RFC §13.3)`);
    return result.ok ? 0 : 1;
  }
  if (sub !== "record" && sub !== "replay") {
    console.error(`rift mock: unknown subcommand "${sub ?? ""}" (have: record, replay, check)`);
    return 2;
  }
  const port = flags.port ? Number(flags.port) : 0;
  const running = await startMockServer({
    mode: sub, storePath: resolve(store), port,
    ...(flags.target ? { targetBaseUrl: flags.target } : {}),
  });
  console.log(`▶ mock ${sub} listening at ${running.url} (store ${store}`
    + `${flags.target ? `, target ${flags.target}` : ""}); Ctrl-C to stop`);
  await new Promise<void>((resolveWait) => {
    const stop = () => { void running.close().then(resolveWait); };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  });
  console.log(`✓ mock ${sub} stopped; store ${store} has ${loadMockStore(store).entries.length} entries`);
  return 0;
}
