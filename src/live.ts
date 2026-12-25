// The live counter: a visitor names a token, our buyer agent buys from our seller agent what a trade in it costs, with our money.
// One process, one purchase at a time. How many there have been is read from the buyer's own ledger, which is written before money leaves,
// so a crash cannot forget one. The limits.json in the buyer's wallet says the same once more, without trusting this file.
import { fork } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { isIP } from "node:net";
import { dirname, extname, join, resolve } from "node:path";
import { formatUnits, isAddress, isAddressEqual, parseUnits } from "viem";
import { Refusal } from "./bill.ts";
import type { Receipt } from "./bill.ts";
import type { Entry, Limits } from "./limits.ts";
import { ended, passAt } from "./pass.ts";
import type { Pass } from "./pass.ts";
import type { Role, Said } from "./live-agent.ts";
import { Store } from "./store.ts";
import { EXAMPLES, OFFER, asked } from "./market.ts";

// ---- config ----

export interface Config {
  /** Must be true before any real money is spent. On a private copy of the chain it does not matter. */
  real: boolean;
  /** Listens on this machine only, on this port and for the seller on the next one. A web server with https goes in front. */
  port: number;
  /** Pages that may start a purchase. */
  origins: string[];
  /** The header in which the web server in front writes the visitor's address. It must overwrite what the visitor sends. "" when nothing is in front. */
  addressHeader: string;
  /** Two wallet folders, and one for the counter itself. */
  buyer: string;
  seller: string;
  folder: string;
  /** In BNB: what an answer costs, and the most the relayer may take for one payment. */
  price: string;
  fee: string;
  /** So many requests one payment buys, as a pass for a day. The first goes to whoever started the payment, the others to whoever comes while
   *  the next payment is not possible yet. 1 is no pass. */
  uses: number;
  /** Payments in 24 hours, and ever, judges and all others together. After the last one the page shows that one. */
  perDay: number;
  total: number;
  /** How many may follow each other at once. Then the next one is possible 24 hours / purchases per day after the last. So nobody can use up a day in a minute. */
  together: number;
  /** A part of perDay and total for whoever comes with this word in the page's address, so that strangers cannot use it up. "" is nobody. */
  judges: { word: string; perDay: number; total: number; together: number };
  /** How many may wait while one runs. */
  queue: number;
  /** The longest order, in characters. An address has 42. */
  text: number;
  /** Payments for one visitor's address in 24 hours. */
  perAddress: number;
}
const KIND: Record<keyof Config, string> = { real: "boolean", port: "number", origins: "object", addressHeader: "string", buyer: "string", seller: "string", folder: "string", price: "string", fee: "string", uses: "number", perDay: "number", total: "number", together: "number", judges: "object", queue: "number", text: "number", perAddress: "number" };

export function readConfig(file: string): Config {
  let c: Record<string, unknown>;
  try {
    c = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw new Refusal(`${file} cannot be read, or is not JSON.`);
  }
  const wrong = [...Object.keys(KIND).filter((k) => typeof c[k] !== KIND[k as keyof Config]), ...Object.keys(c).filter((k) => !(k in KIND))];
  if (wrong.length) throw new Refusal(`${file}: missing, unknown or of the wrong kind: ${wrong.join(", ")}.`);
  const config = c as unknown as Config;
  for (const k of ["port", "uses", "perDay", "total", "together", "queue", "text", "perAddress"] as const) if (!Number.isInteger(config[k]) || config[k] < (k === "queue" ? 0 : 1)) throw new Refusal(`${file}: ${k} must be a whole number.`);
  for (const k of ["price", "fee"] as const) if (!/^0\.\d{1,18}$/.test(config[k]) || parseUnits(config[k], 18) === 0n) throw new Refusal(`${file}: ${k} must be BNB in quotes and below 1, like "0.0002".`);
  if (config.uses > 50) throw new Refusal(`${file}: uses must be 50 or less.`);
  if (config.queue > 10) throw new Refusal(`${file}: nobody waits behind ten others.`);
  if (config.text > 200) throw new Refusal(`${file}: text must be 200 or less.`);
  if (!Array.isArray(config.origins) || !config.origins.every((o) => typeof o === "string" && /^https?:\/\/[^/*]+$/.test(o))) throw new Refusal(`${file}: origins must be a list like ["https://example.com"].`);
  const j = config.judges, whole = (n: unknown) => Number.isInteger(n) && (n as number) >= 0;
  if (!j || Object.keys(j).sort().join() !== "perDay,together,total,word" || !/^([\w-]{8,64})?$/.test(j.word) || ![j.perDay, j.total, j.together].every(whole)) throw new Refusal(`${file}: judges must be {"word": "8 to 64 letters or digits, or empty", "perDay": 4, "total": 60, "together": 4}.`);
  if (j.perDay >= config.perDay || j.total >= config.total) throw new Refusal(`${file}: the judges' part is taken out of perDay and total, and something must be left for others.`);
  for (const k of ["buyer", "seller", "folder"] as const) config[k] = resolve(dirname(file), config[k]);
  if (new Set([config.buyer, config.seller, config.folder]).size < 3) throw new Refusal(`${file}: buyer, seller and folder must be three folders.`);
  return config;
}

/** The limits.json that the buyer's wallet needs for this config. */
export const limitsFor = (c: Config, payee: string): Limits => ({
  BNB: { bill: c.price, day: formatUnits((parseUnits(c.price, 18) + parseUnits(c.fee, 18)) * BigInt(c.perDay), 18), fee: c.fee },
  payees: [payee],
});
/** A second wall that holds when this program has a fault: the wallet itself pays only our seller, and only this much. */
export function mustHold(c: Config, limits: Limits, payee: string) {
  const right = limitsFor(c, payee), over = (k: "bill" | "day" | "fee") => parseUnits(limits.BNB?.[k] ?? "1", 18) > parseUnits(right.BNB![k], 18);
  const only = Array.isArray(limits.payees) && limits.payees.length === 1 && isAddress(limits.payees[0]!) && isAddressEqual(limits.payees[0], payee as `0x${string}`);
  if (limits.USDT || !only || over("bill") || over("day") || over("fee")) throw new Refusal(`limits.json of the buyer allows more than this counter needs. It should be ${JSON.stringify(right)}`);
}

/** Only a node on this machine that calls itself anvil is a private copy of the chain. Everything else is real money, and needs a yes. */
async function network(c: Config) {
  const rpc = process.env.QUIETBILL_RPC ?? "", local = /^http:\/\/(127\.0\.0\.1|localhost):\d+\/?$/.test(rpc);
  const name = async () => (await (await fetch(rpc, { method: "POST", headers: { "content-type": "application/json" }, body: '{"jsonrpc":"2.0","id":1,"method":"web3_clientVersion","params":[]}', signal: AbortSignal.timeout(5000) })).json()) as { result?: unknown };
  const copy = local && /^anvil\b/i.test(String((await name().catch(() => undefined))?.result));
  if (!copy && !c.real) throw new Refusal('This would spend real money. For that the config has to say "real": true.');
  return { rpc, copy };
}

// ---- the two agents ----

export type End = Extract<Said, { say: "goods" | "failed" }>;
export interface Agents {
  /** Where the seller sells, undefined while it is down. */
  seller(): string | undefined;
  /** One try. The same address and text again go on with the same order, and never pay twice. */
  buy(url: string, text: string, on: (said: Said) => void): Promise<End>;
  /** One request out of the pass that was bought at this address. Pays nothing, whatever happens. */
  use(url: string, text: string, on: (said: Said) => void): Promise<End>;
  /** What is left of that pass, undefined when it has ended or never was. */
  pass(url: string): { left: number; of: number } | undefined;
  payments(): Entry[];
  /** Before any money moves: the order as the seller wants it, or why it would be worth nothing. */
  asked(text: string): Promise<{ text: string } | { error: string }>;
  close(): void;
}
const LONGEST = 150_000;

/** The real ones, each in its own process with its own wallet folder. When one of them dies, the counter lives on. */
export async function startAgents(c: Config, log: (line: string) => void, through = (url: string) => url): Promise<Agents & { stopSeller(): Promise<unknown> }> {
  await network(c);
  if (process.env.QUIETBILL_KEY) throw new Refusal("QUIETBILL_KEY is set, and the counter needs two wallets. Each has its key in its own folder.");
  const { QUIETBILL_RPC, QUIETBILL_ASP, QUIETBILL_RELAYER, QUIETBILL_PROXY, NODE_USE_ENV_PROXY, HTTPS_PROXY, HTTP_PROXY, NO_PROXY } = process.env;
  const servers = Object.fromEntries(Object.entries({ QUIETBILL_RPC, QUIETBILL_ASP, QUIETBILL_RELAYER, ...(QUIETBILL_PROXY ? { NODE_USE_ENV_PROXY, HTTPS_PROXY, HTTP_PROXY, NO_PROXY } : {}) }).filter(([, v]) => v !== undefined));
  const start = (home: string, role: Role) => {
    const agent = fork(new URL(`./live-agent${extname(import.meta.url)}`, import.meta.url), { env: { ...servers, QUIETBILL_HOME: home }, silent: true });
    agent.on("error", (e: NodeJS.ErrnoException) => log(`${role.role} fell: ${e.code ?? ""} ${clean(e.message)}`)); // also when no process can be started: without a listener that would end the counter
    if (agent.pid) agent.send(role);
    for (const stream of [agent.stdout, agent.stderr]) stream?.on("data", (d) => log(`${role.role} says: ${clean(String(d))}`));
    return agent;
  };
  /** At once, with the threads and the memory of the prover. */
  const end = (agent?: ChildProcess) =>
    new Promise<void>((over) => {
      if (!agent?.pid || agent.exitCode !== null || agent.signalCode !== null) return over();
      agent.once("exit", () => over()).kill("SIGKILL");
    });
  const store = new Store(c.buyer);
  let url: string | undefined, seller: ChildProcess, buyer: ChildProcess | undefined, closed = false, pause = 2000;
  const open = () =>
    new Promise<void>((ready, fail) => {
      const gone = () => {
        url = undefined;
        fail(new Refusal("The seller did not open."));
        if (!closed) setTimeout(() => void (closed || open().catch(() => {})), (pause = Math.min(pause * 2, 60_000))).unref();
      };
      let agent: ChildProcess;
      try {
        agent = seller = start(c.seller, { role: "seller", price: c.price, text: OFFER, port: c.port + 1, uses: c.uses });
      } catch (e) {
        log(`seller fell: ${clean((e as Error).message)}`);
        return gone(); // some errors do not come as an event, too little memory is one
      }
      agent.on("message", (m) => {
        const said = m as Said;
        if (said.say !== "open") return;
        try {
          mustHold(c, store.limits(), said.payee);
        } catch (e) {
          return fail(e as Error);
        }
        (url = through(said.url)), (pause = 2000);
        ready();
      });
      agent.on("exit", gone);
      if (!agent.pid) agent.on("error", gone); // it never started, so it never exits
    });
  const close = () => ((closed = true), void end(seller), void end(buyer));
  await open().catch((e) => (close(), Promise.reject(e)));
  return {
    seller: () => url,
    payments: () => store.payments().filter((e) => e.kind === "bill"),
    asked: (text) => asked(text),
    close,
    stopSeller: () => end(seller),
    pass(address) {
      const pass = store.read<Pass | null>(passAt(new URL(address)).file, null);
      return pass && !ended(pass.bill) ? { left: pass.bill.uses! - Object.keys(pass.uses).length, of: pass.bill.uses! } : undefined;
    },
    use: (address, text, on) => sent({ role: "buyer", url: address, data: text }, on),
    buy: (address, text, on) => sent({ role: "buyer", url: address, data: text, max: `${c.price} BNB` }, on),
  };
  async function sent(role: Role, on: (said: Said) => void): Promise<End> {
    const agent = (buyer = start(c.buyer, role));
    // Whatever happens to the process, it says nothing about the money. So "maybe", and the next try finds out.
    const lost = (why: string): End => ({ say: "failed", paid: "maybe", expired: false, why });
    const result = await new Promise<End>((done) => {
      const late = setTimeout(() => done(lost("no answer in time")), LONGEST).unref();
      agent.on("message", (m) => { const said = m as Said; said.say === "goods" || said.say === "failed" ? done(said) : on(said); });
      agent.on("error", (e) => done(lost(e.message)));
      agent.on("exit", () => (clearTimeout(late), done(lost("the buyer's process ended"))));
    });
    await end(agent);
    return result;
  }
}

// ---- what a visitor may read, and what the log may hold ----

/** Error messages can quote folders, node addresses with a key in them, or the visitor. None of that goes into the log, and to a visitor goes no message at all. */
export const clean = (why: string, text = "") =>
  (text ? why.replaceAll(text, "[text]") : why).replace(/[a-z]+:\/\/[^\s"'<>)]+/gi, "[address]").replace(/(?:0x)?[0-9a-f]{40,}/gi, "[number]").replace(/(?:~|\.{0,2})?(?:\/[\w.@ -]+){2,}/g, "[file]").replace(/\s+/g, " ").trim().slice(0, 300);

const REASONS: [RegExp, string][] = [
  [/relayer|not on the chain/i, "The relayer does not take our payment right now."],
  [/owner's limit|limits\.json/i, "Our buyer's owner allows no more than this today."],
  [/waits for the pool's screening/i, "The pool has not approved our buyer's money yet."],
  [/not enough approved money/i, "Our buyer has no money left in the pool."],
  [/does not answer|answered \d|broke/i, "The selling agent does not answer."],
];
const reasonOf = (why: string) => REASONS.find(([r]) => r.test(why))?.[1] ?? "Something failed on our side.";
/** Without line breaks and signs that nobody sees. */
const tidy = (text: string) => text.normalize("NFC").replace(/[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Zl}\p{Zp}]+/gu, " ").replace(/\s+/g, " ").trim();

/** An address, or for IPv6 the first 48 bits: a household often has 256 networks of 64 bits, and each would count as a visitor of its own. */
export function visitorOf(req: Pick<IncomingMessage, "headers" | "socket">, header: string): string | undefined {
  const said = header ? req.headers[header.toLowerCase()] : req.socket.remoteAddress;
  if (typeof said !== "string") return undefined;
  const ip = said.trim().replace(/^::ffff:(?=\d+\.)/i, "");
  if (isIP(ip) === 4) return ip;
  if (isIP(ip) !== 6) return undefined;
  const [head = "", tail] = ip.toLowerCase().split("%")[0]!.split("::"), h = head ? head.split(":") : [], t = tail ? tail.split(":") : [];
  const all = tail === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t];
  return all.slice(0, 3).map((x) => parseInt(x, 16).toString(16)).join(":");
}

// ---- the counter ----

const DAY = 86_400;
/** So long the counter stays closed for a purchase that is paid and has no goods, in seconds. */
const PATIENCE = 3600;
const now = () => Math.floor(Date.now() / 1000);
interface Job {
  id: string;
  /** Who ordered it. In memory only, never shown or written. */
  visitor?: string;
  /** Came with the judges' word. */
  judge?: boolean;
  /** Pays nothing: a request out of the pass that the last payment bought. */
  free?: boolean;
  /** Which request of the pass this was. */
  pass?: { n: number; of: number };
  /** Purchases in the ledger before this one. What is there after it, it has paid. */
  from?: number;
  text: string;
  /** What the visitor wrote, where that is not the same: "cake" for CAKE. */
  typed?: string;
  url: string;
  at: number;
  began?: number;
  state: "waiting" | "running" | "done" | "failed";
  steps: { step: "asked" | "bill" | "paid" | "goods"; ms: number }[];
  number?: string;
  receipt?: Receipt;
  /** What the relayer took. */
  fee?: string;
  goods?: string;
  error?: string;
  /** Paid, and asked for its goods this many times without getting them. */
  again?: number;
  /** The counter ended in the middle of it, and the next one went on. */
  restarted?: boolean;
}
interface Last extends Pick<Job, "number" | "receipt" | "fee" | "steps" | "at" | "restarted"> { text?: string; goods?: string; /** Where its pass can be used. Never shown: the end of it opens that visitor's purchase. */ url?: string; /** Purchases in the buyer's ledger by then. */ made?: number }

export async function counter(c: Config, agents: Agents, options: { log?: (line: string) => void; page?: string; pause?: number } = {}) {
  const log = (line: string) => (options.log ?? console.log)(`${new Date().toISOString()} ${line}`);
  const pause = options.pause ?? 2000;
  const { rpc, copy } = await network(c);

  const store = new Store(c.folder);
  const jobs = new Map<string, Job>(), waiting: Job[] = [];
  let current: Job | undefined, closed = false, free: () => void = () => {};
  let ledger = agents.payments(), torn = false;
  let last = store.read<Last | null>("last.json", null);
  if ((last?.made ?? 0) > ledger.length)
    throw new Refusal(`The buyer's payments.json knows ${ledger.length} purchases, this counter has made ${last!.made}. With a ledger that forgets, the limits begin again. Bring the file back, or delete ${store.path("last.json")} to count anew.`);
  let kept = store.read<Pick<Job, "id" | "text" | "url" | "at" | "judge" | "from"> | null>("job.json", null);
  let theirs = new Set(store.read<string[]>("judges.json", [])); // what judges have paid with our money, by the ids of the ledger
  const bought = new Map<string, number[]>(), used = new Map<string, number[]>(); // payments and free requests by visitor, in memory only
  let minute = { at: 0, hits: new Map<string, number>() };

  // Kept for as long as the process lives: a second counter with this folder does not start.
  let release: () => void = () => {};
  await new Promise<void>((held, fail) => void store.exclusive(() => (held(), new Promise<void>((r) => (release = r))), "live.lock", 0).catch(() => fail(new Refusal("This counter is running already."))));

  /** The ledger only grows. When purchases are missing from it, the file was lost or put back while we run, and the limits must not begin again. */
  function recount() {
    const is = agents.payments();
    if (ledger.every((e) => is.some((x) => x.id === e.id))) return void (ledger = is);
    if (!torn) log(`the buyer's payments.json has lost purchases, it knows ${is.length} and there were ${ledger.length}. Closed until the file is back and the counter starts anew`);
    torn = true;
  }

  const isJudge = (word: unknown) => c.judges.word !== "" && word === c.judges.word;
  /** What is left for judges, or for everybody else: right now, today, ever, and when the next one is possible. */
  function room(judge: boolean, turn = false) {
    const j = c.judges.word ? c.judges : { perDay: 0, total: 0, together: 0 };
    const of = judge ? j : { perDay: c.perDay - j.perDay, total: c.total - j.total, together: c.together }, pace = DAY / of.perDay;
    const pending = turn ? 0 : paying().filter((x) => Boolean(x.judge) === judge).length;
    const all = ledger.filter((e) => theirs.has(e.id) === judge), today = all.filter((e) => e.at > now() - DAY).map((e) => e.at).sort((a, b) => a - b);
    let stock = of.together, since = 0; // what is ready to be sold, as it was after the last purchase
    for (const at of today) (stock = Math.max(0, Math.min(of.together, stock + (at - since) / pace) - 1)), (since = at);
    const ready = since ? Math.min(of.together, stock + (now() - since) / pace) : of.together;
    const ever = Math.max(0, of.total - all.length - pending), day = Math.max(0, of.perDay - today.length - pending);
    const left = { now: Math.max(0, Math.min(Math.floor(ready + 1e-9) - pending, day, ever)), today: Math.min(day, ever), ever };
    const next = left.now > 0 || !today.length ? undefined : Math.ceil(Math.max(since + (pending + 1 - stock) * pace, day ? 0 : today[Math.min(today.length - 1, Math.max(0, today.length + pending - of.perDay))]! + DAY));
    return { left, next, pace, perDay: of.perDay };
  }

  const orders = (free: boolean) => [...waiting, ...(current ? [current] : [])].filter((j) => Boolean(j.free) === free), paying = () => orders(false);
  /** What is left of the last pass for those who come now. While a payment runs it is the pass that this one buys. */
  function pass(turn = false): { left: number; of: number } | undefined {
    if (c.uses < 2) return undefined;
    const is = !turn && paying().length ? { left: c.uses - 1, of: c.uses } : last?.url ? agents.pass(last.url) : undefined;
    return is && { ...is, left: Math.max(0, is.left - (turn ? 0 : orders(true).length)) };
  }
  const spent = (why: string) => why === "day" || why === "total";

  /** Why nobody can start a payment now. For a new order everything that waits or runs counts as bought, for the one whose turn it is only what was paid. */
  function shut(judge: boolean, turn = false): { why: string; error: string; next?: string } | undefined {
    if (existsSync(store.path("STOP"))) {
      const until = Date.parse(readFileSync(store.path("STOP"), "utf8").trim()), at = until > Date.now() ? new Date(until).toISOString() : undefined;
      return { why: "stopped", error: `The counter is closed for now.${at ? ` It opens again at ${at.slice(11, 16)} UTC.` : ""}`, ...(at ? { next: at } : {}) };
    }
    if (torn) return { why: "ledger", error: "The counter is closed: our buyer's list of purchases is not complete." };
    const { left, next, pace, perDay } = room(judge, turn), pending = turn ? 0 : paying().length;
    if (ledger.length + pending >= c.total || !left.ever) return { why: "total", error: `${judge ? "All live purchases for judges" : `All ${c.total} live purchases`} have been made. Below is the last one.` };
    if (!left.now) {
      const at = next === undefined ? undefined : new Date(next * 1000).toISOString();
      const rule = judge ? `${perDay} live purchases a day are kept for judges.` : `One live purchase every ${pace < 5400 ? `${Math.round(pace / 60)} minutes` : `${Number((pace / 3600).toFixed(1))} hours`} is on us.`;
      return { why: "day", error: `${rule}${at ? ` The next one is possible at ${at.slice(11, 16)} UTC.` : ""} Below is the last one.`, ...(at ? { next: at } : {}) };
    }
    if ((current?.again ?? 0) >= 3) return { why: "stuck", error: "A purchase is paid and still waits for its goods. The counter opens again when it has them." };
    if (!agents.seller()) return { why: "seller", error: "The selling agent does not answer. Nothing can be bought until it is back." };
  }

  /** Ends an order that has cost nothing. So it does not count against the visitor either. */
  function unpaid(job: Job, why: string) {
    job.state = "failed";
    job.error = `${why.replace(" Below is the last one.", "")} Nothing was paid.`;
    if (job.visitor) (job.free ? used : bought).get(job.visitor)?.pop();
  }

  /** One request out of the pass. Nothing is paid, so nothing has to be written down before, and after a second failure it is over. */
  async function serve(job: Job) {
    const url = `${last!.url}?${job.id}`, short = job.id.slice(0, 8);
    job.began = Date.now();
    job.state = "running";
    job.steps = [{ step: "asked", ms: 0 }];
    for (let tries = 1; ; tries++) {
      const end = await agents.use(url, job.text, (said) => {
        if (said.say === "bill") job.number = said.number;
        if (said.say === "receipt") [job.receipt, job.fee] = [said.receipt, said.fee];
      }).catch((e: Error): End => ({ say: "failed", paid: "no", expired: false, why: e.message }));
      if (closed) return;
      if (end.say === "goods") {
        const is = agents.pass(last!.url!);
        [job.goods, job.state, job.pass] = [end.text, "done", { n: is ? is.of - is.left : c.uses, of: c.uses }];
        job.steps.push({ step: "goods", ms: Date.now() - job.began });
        return log(`${short} used the pass, ${job.pass.n} of ${job.pass.of}, in ${((Date.now() - job.began) / 1000).toFixed(1)} s`);
      }
      log(`${short} pass: ${clean(end.why, job.text)}`);
      if (tries > 1 || /used up/.test(end.why)) return unpaid(job, /used up/.test(end.why) ? "The pass is used up." : reasonOf(end.why));
      await sleep(pause);
      if (closed) return;
    }
  }

  async function run(job: Job) {
    const mark = (step: Job["steps"][number]["step"]) => job.steps.push({ step, ms: Date.now() - job.began! });
    const short = job.id.slice(0, 8), old = job.state === "running";
    job.began = old ? job.at * 1000 : Date.now(); // one that goes on after a restart has taken longer than this process knows
    job.state = "running";
    job.steps = [];
    if (old) job.restarted = true;
    job.from ??= ledger.length;
    mark("asked");
    // On the disk before anything is paid, and once: when the disk is full later, a paid order must not end here. After a crash the counter goes on with this one first.
    if (!old) store.write("job.json", { id: job.id, text: job.text, url: job.url, at: job.at, from: job.from, ...(job.judge ? { judge: true } : {}) });
    for (let tries = 1; ; tries++) {
      const end = await agents.buy(job.url, job.text, (said) => {
        if (said.say === "bill") job.number || mark("bill"), (job.number = said.number); // a second try can have a bill of its own
        if (said.say === "receipt" && !job.receipt) ([job.receipt, job.fee] = [said.receipt, said.fee]), mark("paid");
      }).catch((e: Error): End => ({ say: "failed", paid: "maybe", expired: false, why: e.message })); // no process could be started, which says nothing about an earlier try
      if (closed) return;
      if (end.say === "goods") {
        job.goods = end.text;
        job.state = "done";
        delete job.again;
        mark("goods");
        const ours = EXAMPLES.includes(job.text) ? { text: job.text, goods: job.goods } : {};
        last = { url: job.url, number: job.number, receipt: job.receipt, fee: job.fee, steps: job.steps, at: now(), ...(job.restarted ? { restarted: true } : {}), made: Math.max(ledger.length, agents.payments().length), ...ours } as Last;
        store.write("last.json", last);
        log(`${short} bought ${job.number} in ${(job.steps.at(-1)!.ms / 1000).toFixed(1)} s, ${job.receipt?.transaction}`);
        break;
      }
      log(`${short} try ${tries}, paid: ${end.paid}. ${clean(end.why, job.text)}`);
      const reason = reasonOf(end.why);
      if (end.paid === "no") {
        // Nothing has left. One more try for a hiccup, none when the wallet itself says no, or when the counter was closed meanwhile.
        if (tries === 1 && !/owner|money/.test(reason)) {
          await sleep(pause);
          if (closed) return;
          if (!shut(Boolean(job.judge), true)) continue;
        }
        unpaid(job, reason);
        break;
      }
      if (end.paid === "maybe" && end.expired) {
        job.state = "failed";
        job.error = `${reason} The payment did not arrive before the bill ran out. No answer this time.`;
        break;
      }
      // A payment that landed after its bill had run out never gets a good receipt. That must not close the counter for good.
      if (tries > 3 && now() - job.at > PATIENCE) {
        job.state = "failed";
        job.error = end.paid === "yes" ? "This was paid, but the answer did not come within an hour. We will look into it." : `${reason} After an hour we have stopped trying.`;
        store.write(`lost/${job.id}.json`, { id: job.id, url: job.url, at: job.at, number: job.number, why: clean(end.why, job.text) });
        break;
      }
      // The money has left, or may have. The same order again pays nothing new, so it goes on until the goods are here.
      job.again = tries;
      await sleep(Math.min(pause * 2 ** (tries - 1), 60_000));
      if (closed) return;
    }
    store.remove("job.json");
  }
  const sleep = (ms: number) => new Promise<void>((r) => ((free = r), setTimeout(r, ms)));

  /** A purchase that was running when the last process ended goes first. While STOP lies there it waits, and is not forgotten. */
  function next(): Job | undefined {
    if (!kept) return waiting.shift();
    const job: Job = { ...kept, state: "running", steps: [] };
    kept = null;
    jobs.set(job.id, job);
    log(`${job.id.slice(0, 8)} goes on after a restart`);
    return job;
  }
  /** At its turn. A free one needs a pass, which the payment before it may not have brought. */
  function whyNot(job: Job) {
    const why = shut(Boolean(job.judge), true);
    if (!job.free || (why && !spent(why.why))) return why;
    return pass(true)?.left ? undefined : { error: "The pass is used up." };
  }
  let working = false;
  async function work() {
    if (working) return;
    working = true;
    while (!closed && (current ??= next())) {
      const job = current;
      try {
        recount(); // its owner may have paid from this wallet by hand
        // Whoever has waited very long behind a stuck purchase has gone, and nobody would see the goods.
        const no = job.state !== "waiting" ? undefined : now() - job.at > 600 ? { error: "The purchase before yours took too long." } : whyNot(job);
        if (no) unpaid(job, no.error);
        else await (job.free ? serve(job) : run(job));
      } catch (e) {
        log(`${job.id.slice(0, 8)} fault: ${clean((e as Error).message, job.text)}`);
        if (job.state !== "done") (job.state = "failed"), (job.error ??= "Something failed on our side.");
      }
      if (closed) break;
      recount();
      if (job.judge && job.from !== undefined && ledger.length > job.from) {
        for (const e of ledger.slice(job.from)) theirs.add(e.id);
        try {
          store.write("judges.json", [...theirs]);
        } catch (e) {
          log(`judges.json: ${clean((e as Error).message)}`); // a full disk: after a restart this one counts for the others
        }
      }
      current = undefined;
      for (const [id, j] of jobs) if (j.at < now() - 2 * PATIENCE && j !== job && !waiting.includes(j)) jobs.delete(id);
    }
    working = false;
  }
  const resume = () => void (kept && !existsSync(store.path("STOP")) && work());

  const view = (j: Job) => ({
    id: j.id, state: j.state, steps: j.steps, number: j.number, goods: j.goods, receipt: j.receipt, fee: j.fee, error: j.error, again: j.again, restarted: j.restarted, free: j.free, pass: j.pass,
    ...(j.state === "waiting" ? { before: waiting.indexOf(j) + (current && current !== j ? 1 : 0) } : {}),
    ...(j.state === "running" ? { ms: Date.now() - j.began! } : {}),
  });
  function status(judge: boolean) {
    const no = shut(judge), { left, pace } = room(judge), rest = pass(), free = no !== undefined && spent(no.why) && rest !== undefined && rest.left > 0;
    const { url: _, ...shown } = last ?? {};
    return {
      // `pays`: the next order is a payment. Otherwise it is a request out of the pass, until the pass is used up.
      open: !no || free, pays: !no, ...(free ? (no.next ? { next: no.next } : {}) : no), uses: c.uses, ...(rest ? { pass: rest } : {}), network: copy ? "copy" : "bnb", ...(copy ? { rpc } : {}), offer: OFFER, price: `${c.price} BNB`, longest: c.text, examples: EXAMPLES,
      left, hours: Number((pace / 3600).toFixed(1)), ...(judge ? { judge } : {}), busy: waiting.length + (current ? 1 : 0), last: last ? shown : undefined,
    };
  }

  /** Takes an order, or says why not. Without `text`, which is what the seller gets, it only looks whether anything speaks against it. */
  function order(typed: string, visitor: string, judge: boolean, wanted?: string, text?: string): { status: number; body: object } | undefined {
    const no = (status: number, error: string, why?: string) => ({ status, body: { error, ...(why ? { why } : {}) } });
    const length = [...typed].length;
    // The page chooses the id. So when our answer gets lost, it can ask what became of its order, and sending it twice buys once.
    const same = wanted && jobs.get(wanted);
    if (same) return (same.typed ?? same.text) === typed ? { status: 200, body: view(same) } : no(409, "This order is known already, with another text.");
    if (length === 0) return no(400, "Name a token first.");
    if (length > c.text) return no(400, `This is ${length} characters long, ${c.text} is the most.`);
    const why = shut(judge), left = pass()?.left ?? 0;
    if (why && !(spent(why.why) && left)) return no(503, why.error, why.why);
    if (waiting.length >= c.queue && current) return no(503, "Too many are waiting. Try again in a minute.", "queue");
    if ([...waiting, current].some((j) => j?.visitor === visitor)) return no(429, "Your last purchase is still running. One at a time.", "address");
    const mine = (bought.get(visitor) ?? []).filter((t) => t > now() - DAY);
    const enough = !judge && mine.length >= c.perAddress, free = left > 0 && (why !== undefined || enough);
    // Nobody alone uses up a pass, so that the next one finds something too.
    const uses = (used.get(visitor) ?? []).filter((t) => t > now() - DAY);
    if (free && uses.length >= Math.ceil(c.uses / 2)) return no(429, `That was ${uses.length} requests out of our passes in a day from your internet address. Others want to try it too.`, "address");
    if (enough && !free) return no(429, `That was ${c.perAddress} purchases in a day from your internet address, and we pay for them. Others want to try it too.`, "address");
    if (text === undefined) return undefined;
    const id = wanted ?? randomBytes(16).toString("hex");
    // An address of its own for every purchase. Otherwise the same order would only show the goods bought before.
    const job: Job = { id, visitor, ...(judge ? { judge } : {}), ...(free ? { free } : {}), text, ...(typed === text ? {} : { typed }), url: new URL(id, agents.seller()).href, at: now(), state: "waiting", steps: [] };
    free ? used.set(visitor, [...uses, now()]) : bought.set(visitor, [...mine, now()]);
    jobs.set(id, job);
    waiting.push(job);
    log(`${id.slice(0, 8)} taken, ${length} characters`);
    void work();
    return { status: 202, body: view(job) };
  }

  let asking = 0;
  const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".woff2": "font/woff2", ".json": "application/json", ".png": "image/png" };
  // Node looks for requests that take too long only every 30 seconds by itself, and 200 slow ones would close the counter for that long.
  const server = createServer({ maxHeaderSize: 8192, headersTimeout: 10_000, requestTimeout: 10_000, connectionsCheckingInterval: 2000 }, (req: IncomingMessage, res: ServerResponse) => {
    const origin = req.headers.origin, ours = origin !== undefined && c.origins.includes(origin);
    const answer = (status: number, body?: object) =>
      void res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", vary: "origin", "x-content-type-options": "nosniff", ...(status === 429 ? { connection: "close" } : {}), ...(ours ? { "access-control-allow-origin": origin } : {}), ...(status === 204 ? { "access-control-allow-headers": "content-type", "access-control-max-age": "600" } : {}) }).end(body && JSON.stringify(body));
    const visitor = visitorOf(req, c.addressHeader);
    if (!visitor) return answer(400, { error: "The web server in front does not say who asks." });
    if (minute.at !== Math.floor(now() / 60)) minute = { at: Math.floor(now() / 60), hits: new Map() };
    const hits = (minute.hits.get(visitor) ?? 0) + 1;
    if (hits > 240 || (hits === 1 && minute.hits.size > 20_000)) return answer(429, { error: "Too many requests. Wait a minute." });
    minute.hits.set(visitor, hits);

    const [path = "/", asked = ""] = (req.url ?? "/").split("?");
    if (path === "/live" && req.method === "OPTIONS") return answer(ours ? 204 : 403);
    if (path === "/live" && req.method === "GET") return resume(), answer(200, status(isJudge(new URLSearchParams(asked).get("for"))));
    if (path === "/live" && req.method === "POST") {
      // A browser names the page it comes from, and asks first for this content type. So no other page can spend our purchases with its visitors.
      if (!ours) return answer(403, { error: "Purchases start on our own page only." });
      if (!/^application\/json\b/.test(req.headers["content-type"] ?? "")) return answer(415, { error: "Send JSON." });
      const parts: Buffer[] = [];
      let size = 0;
      req.on("data", (d: Buffer) => ((size += d.length) <= 4000 ? parts.push(d) : undefined));
      req.on("error", () => {});
      return void req.on("end", async () => {
        if (closed) return answer(503, { error: "The counter closes." });
        let said: { text?: unknown; id?: unknown; for?: unknown } = {};
        try {
          if (size <= 4000) said = JSON.parse(Buffer.concat(parts).toString("utf8")) ?? {};
        } catch {}
        const { text, id } = said;
        if (size > 4000) return answer(413, { error: `${c.text} characters are the most.` });
        if (typeof text !== "string") return answer(400, { error: 'Send {"text": "…"}.' });
        if (id !== undefined && !(typeof id === "string" && /^[0-9a-f]{32}$/.test(id))) return answer(400, { error: "An id is 32 of the signs 0-9 and a-f." });
        const typed = tidy(text), judge = isJudge(said.for), look = order(typed, visitor, judge, id);
        if (look) return answer(look.status, look.body);
        // Asking the chain takes a moment, and in the meantime somebody else may have taken the last one. So order() looks at everything again.
        if (asking >= 5) return answer(503, { error: "Too many at once. Try again in a moment." });
        asking++;
        const wants = await agents.asked(typed).catch(() => ({ error: "The chain does not answer right now, so we cannot look whether anybody trades this. Nothing was bought. Try again in a minute." })).finally(() => asking--);
        if (closed) return answer(503, { error: "The counter closes." });
        if ("error" in wants) return answer(400, { error: wants.error });
        const { status, body } = order(typed, visitor, judge, id, wants.text)!;
        answer(status, body);
      });
    }
    const id = /^\/live\/([0-9a-f]{32})$/.exec(path)?.[1];
    if (id && req.method === "GET") {
      const job = jobs.get(id);
      return job ? answer(200, view(job)) : answer(404, { error: "This purchase is not known here. The counter may have started anew." });
    }
    // The page itself, for a look on this machine. In public a web server can do that.
    const file = options.page && req.method === "GET" ? join(options.page, path === "/" ? "index.html" : path) : undefined;
    if (file && /^\/(?:[\w-]+\/)*[\w-]*(?:\.[\w]+)?$/.test(path) && TYPES[extname(file)] && existsSync(file)) return void res.writeHead(200, { "content-type": TYPES[extname(file)], "x-content-type-options": "nosniff" }).end(readFileSync(file));
    return answer(404, { error: "Nothing here." });
  });
  server.maxConnections = 200;
  const close = () => {
    closed = true;
    free();
    agents.close();
    server.closeAllConnections();
    server.close();
    release();
  };
  await new Promise<void>((ready, fail) => server.once("error", fail).listen(c.port, "127.0.0.1", ready)).catch((e) => (close(), Promise.reject(e)));

  resume();
  log(`open on port ${c.port}, ${copy ? "a private copy of the chain" : "REAL MONEY"}, ${ledger.length} of ${c.total} purchases made`);
  return { url: `http://127.0.0.1:${c.port}/`, close };
}
