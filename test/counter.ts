// Two wallets on the private copy of BNB Chain, ready for the live counter: registered, the buyer with an approved deposit and tight limits.
import { execFile } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { NoteStorageAdapter } from "@0xbow/privacy-pools-v2-sdk";
import { CHAIN_ID } from "../src/chain.ts";
import { limitsFor, readConfig } from "../src/live.ts";
import type { Config } from "../src/live.ts";
import { openWallet } from "../src/pool.ts";
import { Store } from "../src/store.ts";
import type { Fork } from "./fork.ts";

const CLI = join(import.meta.dirname, "../src/cli.ts");
/** live.json as it would be used in public, with folders and a port for this run. */
export async function prepare(fork: Fork, change: Partial<Config> = {}): Promise<Config> {
  const home = (who: string) => join(fork.homes, who);
  const run = (who: string, ...args: string[]) => promisify(execFile)(process.execPath, [CLI, ...args], { env: { PATH: process.env.PATH, HOME: fork.homes, ...fork.env, QUIETBILL_HOME: home(who) }, timeout: 240_000 });
  const store = (who: string) => new Store(home(who));
  // One after the other: each registration builds on the root that the last one left.
  for (const who of ["buyer", "seller"]) {
    await fork.fund(store(who).account(true).address, "0.05");
    await run(who, "setup", "--send");
  }
  await run("buyer", "deposit", "0.02", "--send");
  await run("buyer", "status"); // notes the deposit's label in its store, where we read it to approve it
  const account = store("buyer").account(), { storage } = await openWallet(store("buyer"), account);
  await fork.approve(((await new NoteStorageAdapter(CHAIN_ID, storage, account.address).getState())?.notes ?? []).map((n) => n.label));

  const port = change.port ?? 20_000 + 2 * Math.floor(Math.random() * 6000), file = join(fork.homes, "live.json");
  writeFileSync(file, JSON.stringify({ ...readConfig(join(import.meta.dirname, "../live.json")), buyer: home("buyer"), seller: home("seller"), folder: home("counter"), port, origins: [`http://127.0.0.1:${port}`], ...change }));
  const config = readConfig(file);
  store("buyer").write("limits.json", limitsFor(config, store("seller").account().address));
  Object.assign(process.env, fork.env); // the counter runs in this process and passes these on to its two agents
  return config;
}
