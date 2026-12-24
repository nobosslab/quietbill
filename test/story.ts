// The whole story on a private copy of BNB Chain, no real money: npm run story
// Both agents run the real command line against the real contracts. We play the screening service and the relayer.
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { CHAIN_ID } from "../src/chain.ts";
import { openWallet } from "../src/pool.ts";
import { NoteStorageAdapter } from "@0xbow/privacy-pools-v2-sdk";
import { Store } from "../src/store.ts";
import { startFork } from "./fork.ts";

const CLI = join(import.meta.dirname, "../src/cli.ts");
const say = (text: string) => console.log(`\n\x1b[1m${text}\x1b[0m`);
say("Copying BNB Chain to this machine, up to two minutes…");
const fork = await startFork();
const home = (who: string) => join(fork.homes, who);

const envOf = (who: string) => ({ PATH: process.env.PATH, HOME: fork.homes, ...fork.env, QUIETBILL_HOME: home(who) });
const short = (text: string) => text.replaceAll(fork.homes + "/", "");
const show = (who: string, args: string[]) => console.log(`\n\x1b[36m${who}\x1b[0m $ quietbill ${short(args.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(" "))}`);
const print = (text: string) => console.log(short(text.trimEnd()).replace(/^/gm, "  "));
let shop: ChildProcess | undefined;

/** Runs a command as this agent and shows it. A refusal is part of the story when it is expected. */
async function run(who: string, args: string[], refusal = false): Promise<string> {
  show(who, args);
  const child = spawn(process.execPath, [CLI, ...args], { env: envOf(who) });
  let text = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (d) => (text += d));
  const code = await new Promise((r) => child.on("close", r));
  print(text);
  if ((code === 0) === refusal) throw new Error("The story went another way than it should.");
  return text;
}
const addressOf = (who: string) => new Store(home(who)).account().address;

try {
  say("1. Two agents make their wallets and register in the pool");
  for (const who of ["translator", "publisher"]) {
    await run(who, ["setup"]);
    await fork.fund(addressOf(who), "0.05");
    await run(who, ["setup", "--send"]);
  }

  say("2. The publisher puts money into the pool, once. The pool's operator screens it");
  await run("publisher", ["deposit", "0.02", "--send"]);
  await run("publisher", ["status"]);
  const account = new Store(home("publisher")).account();
  const { storage } = await openWallet(new Store(home("publisher")), account);
  await fork.approve(((await new NoteStorageAdapter(CHAIN_ID, storage, account.address).getState())?.notes ?? []).map((n) => n.label));
  await run("publisher", ["status"]);

  say("3. The translator opens a shop: any command becomes a paid address");
  // A real shop would start a model here. This one knows a single sentence.
  const words = join(fork.homes, "translate.sh");
  writeFileSync(words, 'read line; case "$line" in "The harvest was good this year.") echo "Die Ernte war gut in diesem Jahr.";; *) exit 1;; esac');
  const offer = ["sell", "0.004", "--for", "One translation into German", "--run", `sh ${words}`, "--port", "0"];
  show("translator", offer);
  shop = spawn(process.execPath, [CLI, ...offer], { env: envOf("translator") });
  const url = await new Promise<string>((done, fail) => {
    shop!.stdout!.on("data", (d) => { const m = /http:\S+/.exec(String(d)); if (m) (print(String(d)), done(m[0])); });
    shop!.stderr!.on("data", (d) => print(String(d)));
    shop!.on("close", () => fail(new Error("The shop closed.")));
  });
  const order = ["buy", url, "--data", "The harvest was good this year."];

  say("4. The publisher's agent asks. The answer is 402 Payment Required, with a signed bill");
  await run("publisher", order);

  say("5. It agrees to less than the price, so nothing is paid");
  await run("publisher", [...order, "--max", "0.003 BNB"], true);

  say("6. It agrees to the price: pays inside the pool, shows the receipt, gets the translation");
  const bought = await run("publisher", [...order, "--max", "0.004 BNB"]);

  say("7. The translator sees the money, and not who paid");
  await run("translator", ["inbox"]);

  say("8. The publisher's owner asks what the money was for. Anybody who gets the receipt can check it");
  await run("publisher", ["check", /\S+\.receipt\.json/.exec(bought)![0]]);
  say("That is all. This was a copy of the chain, so the transaction links above lead nowhere. The copy and both wallets are deleted now.\n");
  shop.removeAllListeners("close");
  shop.kill();
  fork.stop();
  process.exit(0);
} catch (e) {
  console.error((e as Error).message);
  shop?.kill();
  fork.stop();
  process.exit(1);
}
