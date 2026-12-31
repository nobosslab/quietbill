// QUIETBILL_PROXY=nym sends everything through Nym's mixnet: seller, relayer, screening service, chain node, LI.FI and circuit files.
// They see the address of a Nym exit. TLS ends in this process, so the exit cannot read or change a request. When the mixnet fails, the command fails.
import net from "node:net";
import { Refusal } from "./bill.ts";
import { RPC } from "./chain.ts";
import { throughNym } from "./proxy.ts";

/** Nym's list of nodes. The only name that is asked for directly, apart from the entry gateway. */
const NYM = "validator.nymtech.net";
const HERE = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
/** One trip takes 1 to 10 seconds, the pool's list about a minute, and the circuit files of a first payment had not all come after 40. So the callers'
 *  own limits, made for a direct line, do not count here. */
const LIMIT = 330_000, FILES = 60 * 60_000, OPEN = 60_000, FIRST = 30_000, KEEP = 180_000;
/** Some exits never answer. Nym's library opens one tunnel per process, so the command starts anew then, before it has done anything. */
const TRIES = 4, TRY = "QUIETBILL_NYM_TRY";
const within = <T>(ms: number, what: string, work: Promise<T>) => {
  let timer: NodeJS.Timeout;
  return Promise.race([work, new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error(`${what} in ${ms / 1000} s`)), ms); })]).finally(() => clearTimeout(timer));
};

/** No connection of this process leaves the machine, whatever library asks for it, except to `own`: the list of nodes and the entry gateway. */
function guard(own: Set<string>) {
  const connect = net.Socket.prototype.connect as (...a: unknown[]) => net.Socket;
  net.Socket.prototype.connect = function (this: net.Socket, ...a: unknown[]) {
    const first = [a[0]].flat()[0], to = (typeof first === "object" && first ? first : Number.isNaN(Number(first)) ? { path: first } : { port: first, host: typeof a[1] === "string" ? a[1] : undefined }) as { path?: string; host?: string; port?: unknown };
    const host = to.host ?? "localhost";
    if (!to.path && !HERE.has(host) && !own.has(`${host}:${to.port}`)) throw new Refusal(`Refused a direct connection to ${host}: it would show your internet address.`);
    return connect.apply(this, a);
  } as typeof net.Socket.prototype.connect;
}

type Mixnet = Pick<typeof import("@nymproject/mix-fetch"), "setupMixTunnel" | "mixFetch">;
/** Opens one tunnel for this command and puts it in the place of `fetch`. Nothing else here uses the network. */
export async function throughMixnet(load: () => Promise<Mixnet> = () => import("@nymproject/mix-fetch")) {
  if (!throughNym(process.env)) return;
  const own = new Set([`${NYM}:443`]), direct = globalThis.fetch, Socket = globalThis.WebSocket, log = console.log;
  let opening = true;
  guard(own);
  // Nym's library asks its list of nodes with the global fetch and reaches its gateway with the global WebSocket.
  globalThis.WebSocket = class extends Socket {
    constructor(url: string | URL, protocols?: string | string[]) {
      const at = new URL(url);
      if (opening) own.add(`${at.hostname}:${at.port || 443}`);
      super(url, protocols);
    }
  };
  // It also writes its progress to standard output, where our answers belong.
  console.log = (...a) => (!/[\\/]mix-tunnel[\\/]/.test(new Error().stack ?? "") ? log(...a) : process.env.QUIETBILL_DEBUG ? console.error(...a) : undefined);

  let told = false;
  const lists = new Map<string, { at: number; answer: Promise<Response> }>();
  let mix: Mixnet["mixFetch"] | undefined;
  globalThis.fetch = async (input, init) => {
    const request = typeof input === "object" && "url" in input ? input : undefined, url = new URL(request?.url ?? String(input));
    if (HERE.has(url.hostname) || url.hostname === NYM) return direct(input, init);
    const ask = async () => {
      if (!mix) throw new Error("The mixnet is not open yet.");
      const large = url.hostname === "media.githubusercontent.com";
      if (large && !told) console.error("Loading circuit files through the mixnet. This can take an hour. MANUAL.md, \"Hide your internet address\", shows how to load them first. Nothing is paid before they are here.");
      told ||= large;
      // Without the caller's signal: see LIMIT.
      return within(large ? FILES : LIMIT, `${url.hostname} did not answer through the mixnet`, mix(request ? new Request(request, { signal: null }) : input, { ...init, signal: null }));
    };
    // The pool's whole list, 1.3 MB. One command reads it three times, and whoever reads it asks the chain for what came after.
    if (!url.pathname.endsWith("/event-snapshot/payload")) return ask();
    const had = lists.get(url.href);
    if (had && Date.now() - had.at < KEEP) return (await had.answer).clone();
    const answer = ask();
    lists.set(url.href, { at: Date.now(), answer });
    answer.then((r) => r.ok || lists.delete(url.href), () => lists.delete(url.href));
    return (await answer).clone();
  };
  try {
    const { setupMixTunnel, mixFetch } = await load();
    await within(OPEN, "No way in", setupMixTunnel({ clientId: `quietbill-${crypto.randomUUID()}` }));
    mix = mixFetch;
    await within(FIRST, "The exit was silent", globalThis.fetch(process.env.QUIETBILL_RPC ?? RPC, { method: "POST", headers: { "content-type": "application/json" }, body: '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}' }).then((r) => r.arrayBuffer()));
  } catch (e) {
    const n = Number(process.env[TRY] ?? 1), why = `Way ${n} into the Nym mixnet failed: ${(e as Error)?.message ?? e}.`;
    if (n >= TRIES || !process.execve) throw new Refusal(`${why} Nothing was asked for or paid. Run the same command again, each start takes another way.`);
    console.error(`${why} Trying another one.`);
    process.execve(process.execPath, [process.execPath, ...process.execArgv, ...process.argv.slice(1)], { ...process.env, [TRY]: String(n + 1) } as NodeJS.ProcessEnv);
  } finally {
    opening = false;
  }
}
