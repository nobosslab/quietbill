// The live counter on a private copy of BNB Chain, no real money: npm run live
// Prints an address for the browser and runs until Ctrl-C. With a sentence it buys once without a browser: npm run live -- "The harvest was good this year."
import { existsSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { counter, startAgents } from "../src/live.ts";
import { prepare } from "./counter.ts";
import { startFork } from "./fork.ts";

const page = join(import.meta.dirname, "../dist"), sentence = process.argv[2], log = (line: string) => console.log(`  ${line}`);
if (!existsSync(join(page, "index.html"))) execFileSync("sh", [join(import.meta.dirname, "../web/build.sh")], { stdio: "inherit" });
console.log("Copying BNB Chain to this machine and giving two agents a wallet each, up to two minutes…");
const fork = await startFork();
let shop: { url: string; close: () => void } | undefined;
const stop = (code: number) => (shop?.close(), fork.stop(), process.exit(code));
for (const s of ["SIGINT", "SIGTERM"]) process.once(s, () => stop(0));
try {
  const config = await prepare(fork, { port: Number(process.env.PORT ?? 8404), addressHeader: "", perAddress: 20, perDay: 80 });
  shop = await counter(config, await startAgents(config, log), { log, page });
  if (!sentence) console.log(`\nOpen ${shop.url} and type a sentence. Ctrl-C stops everything and deletes the copy.\n`);
  else {
    const ask = async (path: string, body?: object) => (await fetch(shop!.url + path, body ? { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", origin: config.origins[0]! } } : {})).json() as Promise<any>;
    let job = await ask("live", { text: sentence });
    while (job.id && !/done|failed/.test(job.state)) await new Promise((r) => setTimeout(r, 300)), (job = await ask(`live/${job.id}`));
    console.log(JSON.stringify(job, null, 2));
    stop(job.state === "done" ? 0 : 1);
  }
} catch (e) {
  console.error((e as Error).message);
  stop(1);
}
