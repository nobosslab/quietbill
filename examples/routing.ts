// Where does Quiet Bill connect to, with the Nym mixnet and without it, and how long does it take? Writes docs/routing.json for docs/routing.md.
//   node examples/routing.ts [ROUNDS]                    free: price, receipt check, and status when QUIETBILL_HOME is set, both ways in turn
//   node examples/routing.ts exits [N]                   free: N tunnels, three at a time, and one question to every server through each
//   node examples/routing.ts one mixnet|clearnet ARGS…   one command of quietbill, for example buy URL --max "0.00005 BNB". It can pay!
//   node examples/routing.ts table                       the numbers in docs/routing.json, no network
// Every run is written down, also the failed ones. Two witnesses watch: Node's own sockets and name lookups inside the process, and lsof from outside.
import { execFile, spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

type Way = "mixnet" | "clearnet";
type Asked = { way: Way; host: string; what: string; ms: number; status?: number; bytes?: number; error?: string };
type Run = { date: string; way: Way; command: string; ok: boolean; ms: number; tries: number; said?: string; asked: Asked[]; sockets: string[]; names: string[]; system: string[]; echo?: string };
type File = { runs: Run[]; echo: { date: string; way: Way; address: string; ms: number; exit?: string }[]; before?: unknown[] };

const SPY = process.env.ROUTING_SPY, here = import.meta.dirname, file = join(here, "../docs/routing.json"), ECHO = "https://api.ipify.org?format=json";
/** Your own address is never written down, not even a part of it. */
const OWN = "our own";

if (SPY) {
  // Inside the watched process, loaded before anything of Quiet Bill.
  const { default: net } = await import("node:net"), { default: dns } = await import("node:dns");
  const say = (line: object) => appendFileSync(SPY, JSON.stringify(line) + "\n"), connect = net.Socket.prototype.connect as (...a: unknown[]) => object, lookup = dns.lookup as (...a: unknown[]) => unknown;
  net.Socket.prototype.connect = function (this: object, ...a: unknown[]) {
    const to = ([a[0]].flat()[0] ?? {}) as { path?: string; host?: string; port?: number };
    if (!to.path) say({ socket: `${to.host}:${to.port}` });
    return connect.apply(this, a);
  } as never;
  (dns as { lookup: unknown }).lookup = (name: string, ...rest: unknown[]) => (say({ name }), lookup(name, ...rest));
  const watched = (real: typeof fetch, way: Way): typeof fetch => async (input, init) => {
    const url = new URL(typeof input === "object" && "url" in input ? input.url : String(input)), start = performance.now();
    if (way === "mixnet" && url.hostname === "validator.nymtech.net") return real(input, init); // goes on to the direct one, which writes it down
    let what = init?.method ?? "GET";
    try { what = ([JSON.parse(String(init?.body))].flat() as { method: string }[]).map((x) => x.method ?? what).join(" + "); } catch {}
    const done = (rest: object) => say({ asked: { way, host: url.hostname, what: `${what}${what === "GET" || what === "POST" ? ` ${url.pathname}` : ""}`.slice(0, 90), ms: Math.round(performance.now() - start), ...rest } });
    try {
      const answer = await real(input, init);
      if (way === "mixnet") done({ status: answer.status, bytes: (await answer.clone().arrayBuffer()).byteLength });
      else done({ status: answer.status });
      return answer;
    } catch (e) {
      done({ error: String((e as Error)?.message ?? e).slice(0, 200) });
      throw e;
    }
  };
  // mixnet.ts puts its own fetch in this place. What comes in later than the first one is the mixnet's.
  let now = watched(globalThis.fetch, "clearnet");
  Object.defineProperty(globalThis, "fetch", { configurable: true, get: () => now, set: (f: typeof fetch) => { now = watched(f, "mixnet"); } });
  if (process.env.ROUTING_ECHO) {
    const { throughMixnet } = await import("../src/mixnet.ts");
    await throughMixnet().catch((e: Error) => { console.error(e.message); process.exit(1); });
    const chainId = { method: "POST", headers: { "content-type": "application/json" }, body: '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}' }, git = "0xbow-io/privacy-pools-v2-monorepo/61fac03acd1fc306164ddc234f7fac4147d04493/packages/circuits/build/transact_1x2/groth16_vkey.json";
    // The answers go into the log like all others. Here only the address counts, a server that does not answer does not end the round.
    if (process.env.ROUTING_ECHO === "all") for (const [url, how] of [["https://bsc-rpc.publicnode.com", chainId], ["https://bsc-dataseed.bnbchain.org", chainId], ["https://relayer-v2-prod-149184580131.us-east1.run.app/v1/details/evm/56"], ["https://api-v2.0xbow.io/association-set/leaves?chainId=56"], ["https://shop.nobosslab.com/quotes", { method: "POST", body: "CAKE" }], [`https://raw.githubusercontent.com/${git}`]] as [string, RequestInit?][]) await fetch(url, how).catch(() => {});
    console.log((await (await fetch(ECHO)).json() as { ip: string }).ip);
    process.exit(0);
  }
}

const load = (): File => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { runs: [], echo: [] });
const save = (change: (f: File) => void) => { const f = load(); change(f); writeFileSync(file, `{${Object.entries(f).map(([k, rows]) => `"${k}": [\n${rows.map((r) => JSON.stringify(r)).join(",\n")}\n]`).join(",\n")}}\n`); };
/** What the system says this process is connected to, UDP too. Only the other side is written down. */
const seenBySystem = (pid: number) => new Promise<string[]>((done) => execFile("lsof", ["-nP", "-a", "-p", String(pid), "-i"], (_, out) =>
  done([...(out ?? "").matchAll(/\s(TCP|UDP)\s+(?:\S+->)?(\S+)/g)].map((m) => `${m[1]} ${m[2]}`).filter((to) => !/ (127\.0\.0\.1|localhost|\[::1\]|\*):/.test(to)))));

async function watch(way: Way, args: string[], echo?: "one" | "all"): Promise<Run> {
  const dir = mkdtempSync(join(tmpdir(), "quietbill-routing-")), log = join(dir, "log"), date = new Date().toISOString(), start = performance.now();
  writeFileSync(log, "");
  const { QUIETBILL_PROXY: _, ...rest } = process.env;
  const child = spawn(process.execPath, ["--import", import.meta.filename, join(here, "../src/cli.ts"), ...args], { stdio: ["ignore", "pipe", "pipe"], env: { ...rest, ROUTING_SPY: log, ...(way === "mixnet" ? { QUIETBILL_PROXY: "nym" } : {}), ...(echo ? { ROUTING_ECHO: echo } : {}), ...(echo === "all" ? { QUIETBILL_NYM_TRY: "4" } : {}) } });
  let out = "", err = "";
  child.stdout.on("data", (d) => { out += d; });
  child.stderr.on("data", (d) => { err += d; process.stderr.write(d); });
  const system = new Set<string>();
  let over = false;
  const looking = (async () => { while (!over) { for (const to of await seenBySystem(child.pid!)) system.add(to); await new Promise((r) => setTimeout(r, 300)); } })();
  const code = await new Promise<number>((done) => child.on("close", (c) => done(c ?? 99)));
  const ms = Math.round(performance.now() - start);
  over = true;
  await looking;
  const lines = readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as { socket?: string; name?: string; asked?: Asked });
  rmSync(dir, { recursive: true });
  if (!echo) process.stdout.write(out);
  const uniq = (a: (string | undefined)[]) => [...new Set(a.filter((x) => x !== undefined))];
  return {
    date, way, command: echo === "all" ? "every server once" : echo ? "echo" : args.map((a) => (a.startsWith("/") ? basename(a) : a)).join(" "), ok: code === 0, ms, tries: 1 + err.split("Trying another one.").length - 1,
    ...(code ? { said: err.trim().split("\n").at(-1)!.replaceAll(/\/\S+/g, "…").slice(0, 300) } : {}),
    asked: lines.flatMap((l) => l.asked ?? []), sockets: uniq(lines.map((l) => l.socket)), names: uniq(lines.map((l) => l.name)), system: [...system], ...(echo ? { echo: out.trim() } : {}),
  };
}
/** Nym's public list of nodes says whose address that is. */
async function nodeAt(address: string) {
  for (let page = 0, seen = 0, total = 1; seen < total; page++) {
    const { data, pagination } = await (await fetch(`https://validator.nymtech.net/api/v2/nym-nodes/described?page=${page}`)).json() as { data: { node_id: number; description: { host_information: { ip_address: string[]; hostname?: string }; declared_role?: { exit_ipr?: boolean } } }[]; pagination: { total: number } };
    const node = data.find((n) => n.description.host_information.ip_address.includes(address));
    if (node) return `node ${node.node_id}, ${node.description.host_information.hostname ?? "no name"}, ${node.description.declared_role?.exit_ipr ? "exit" : "not listed as an exit"}`;
    if (!data.length) break;
    seen += data.length; total = pagination.total;
  }
  return "not in Nym's list";
}
async function keepEcho(run: Run, echo?: string) {
  const exit = run.ok && run.way === "mixnet" ? await nodeAt(echo!).catch(() => undefined) : undefined;
  save((f) => { f.echo.push({ date: run.date, way: run.way, address: !run.ok ? "no answer" : run.way === "clearnet" ? OWN : echo!, ms: run.ms, ...(exit ? { exit } : {}) }); f.runs.push(run); });
}
const keep = (run: Run) => { save((f) => f.runs.push(run)); console.error(`${run.way.padEnd(8)} ${run.command.padEnd(44)} ${run.ok ? "ok    " : "FAILED"} ${(run.ms / 1000).toFixed(1)} s, sockets to ${run.sockets.join(", ")}`); };

const median = (a: number[]) => { const s = a.toSorted((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };
const spread = (a: number[]) => (a.length ? `${(median(a) / 1000).toFixed(1)} (${(Math.min(...a) / 1000).toFixed(1)} to ${(Math.max(...a) / 1000).toFixed(1)}, n=${a.length})` : "none");
function table() {
  const { runs, echo } = load(), ways = ["clearnet", "mixnet"] as const;
  console.log("| Command | without, s | with, s | failed with |\n|---|---|---|---|");
  for (const c of new Set(runs.map((r) => r.command))) {
    const of = (w: Way, ok: boolean) => runs.filter((r) => r.command === c && r.way === w && r.ok === ok).map((r) => r.ms);
    console.log(`| ${c} | ${spread(of("clearnet", true))} | ${spread(of("mixnet", true))} | ${of("mixnet", false).length} |`);
  }
  console.log("\n| Host, one request | without, s | with, s | failed with |\n|---|---|---|---|");
  const all = runs.flatMap((r) => r.asked.map((a) => ({ ...a, way: r.way, direct: a.way === "clearnet" })));
  for (const h of new Set(all.filter((a) => a.host !== "127.0.0.1").map((a) => a.host))) {
    const of = (w: Way) => all.filter((a) => a.host === h && a.way === w && !a.error).map((a) => a.ms);
    console.log(`| ${h} | ${spread(of("clearnet"))} | ${spread(of("mixnet"))} | ${all.filter((a) => a.host === h && a.way === "mixnet" && a.error).length} |`);
  }
  for (const w of ways) {
    const mine = runs.filter((r) => r.way === w), uniq = (f: (r: Run) => string[]) => [...new Set(mine.flatMap(f))].join(", ");
    console.log(`\n${w}: ${mine.length} runs, ${mine.filter((r) => !r.ok).length} failed, ${mine.reduce((n, r) => n + r.tries, 0)} starts\n  sockets: ${uniq((r) => r.sockets)}\n  names: ${uniq((r) => r.names)}\n  system: ${uniq((r) => r.system)}`);
  }
  for (const e of echo) console.log(`${e.date} ${e.way} ${e.address} ${e.exit ?? ""}`);
}

if (!SPY) {
  const [mode, way, ...args] = process.argv.slice(2);
  if (mode === "table") table();
  else if (mode === "exits") {
    let left = Number(way ?? 12);
    await Promise.all([1, 2, 3].map(async () => { while (left-- > 0) { const { echo, ...run } = await watch("mixnet", ["status"], "all"); await keepEcho(run, echo); } }));
    table();
  }
  else if (mode === "one") {
    if (way !== "mixnet" && way !== "clearnet") throw new Error("mixnet or clearnet?");
    keep(await watch(way, args));
  } else {
    const flows = [["quote", "https://shop.nobosslab.com/"], ["check", join(here, "../web/agent-receipt.json")], ...(process.env.QUIETBILL_HOME ? [["status"]] : [])];
    for (let i = 0; i < Number(mode ?? 1); i++) {
      for (const w of ["clearnet", "mixnet"] as const) {
        const { echo, ...run } = await watch(w, ["status"], "one");
        await keepEcho(run, echo);
      }
      for (const flow of flows) for (const w of ["clearnet", "mixnet"] as const) keep(await watch(w, flow));
    }
    table();
  }
}
