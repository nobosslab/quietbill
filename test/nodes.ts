// One node made of several free ones. It stands between the copy of the chain and the internet.
// The copy knows only what it has been asked before: every account and every storage slot that is touched for the first time it asks for at
// a public node. Such a node may refuse, count our questions, or need 19 seconds for one answer. So a question goes to the node that was
// quickest so far, a moment later to the next one as well, and the first good answer counts. When all refuse, it waits and tries again.
import http from "node:http";
import type { AddressInfo } from "node:net";

/** They answered questions about old state for free on December 24, 2026. Most forget it after some minutes or hours, the first three keep it. */
export const FREE = [
  "https://56.rpc.thirdweb.com", "https://bsc.api.pocket.network", "https://bsc-mainnet.public.blastapi.io",
  "https://public-bsc-mainnet.fastnode.io", "https://api.zan.top/bsc-mainnet", "https://bsc-rpc.publicnode.com", "https://bsc-mainnet.gateway.tatum.io",
];
export interface Patience {
  /** After so many ms without an answer the next node is asked as well. */
  next: number;
  /** After so many ms an answer is given up. */
  most: number;
  /** A node that refused or was slow comes last for so many ms. */
  rest: number;
  /** When every node has refused: how long to wait before each new round. */
  rounds: number[];
}
const USUAL: Patience = { next: 2_000, most: 12_000, rest: 30_000, rounds: [500, 2_000, 5_000] };
/** "Nothing" is a usual answer here: anvil passes on every question about a transaction it does not know, also about our own in the
 *  moment before it is mined. Everywhere else it means that the node has forgotten. */
const NOTHING = new Set(["eth_getTransactionReceipt", "eth_getTransactionByHash"]);
/** Only some nodes know it. Without it anvil asks for balance, count and code, which all of them know. */
const RARE = new Set(["eth_getAccountInfo"]);
/** Whatever is signed on the copy stays on the copy, also if anvil should ever want to pass it on. */
const stays = (method: string) => RARE.has(method) || /^(eth_send|eth_sign|personal_)/.test(method);

export interface Asked { method: string; params: unknown[]; ms: number; host: string; refused: string[] }

export async function startNodes(urls = FREE, patience: Partial<Patience> = {}, say: (text: string) => void = console.error) {
  const { next, most, rest, rounds } = { ...USUAL, ...patience };
  const nodes = urls.map((url, i) => ({ url, host: new URL(url).host, ms: 300 + i, busy: 0, until: 0, why: "" }));
  type Node = (typeof nodes)[number];
  const asked: Asked[] = [], kept = new Map<string, Promise<unknown>>();
  let told = false;

  async function one(node: Node, method: string, params: unknown[]): Promise<unknown> {
    const start = Date.now();
    node.busy++;
    try {
      const answer = await fetch(node.url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(most) });
      const said = answer.ok ? await answer.json() : { error: { message: String(answer.status) } };
      if (said.error) throw new Error(String(said.error.message ?? "an error").slice(0, 100));
      if (said.result === undefined || (said.result === null && !NOTHING.has(method))) throw new Error("knows nothing");
      node.ms = (node.ms * 3 + Date.now() - start) / 4;
      return said.result;
    } catch (e) {
      node.until = Date.now() + rest;
      node.why = (e as Error).name === "TimeoutError" ? `no answer in ${most / 1000} seconds` : (((e as Error).cause as { code?: string } | undefined)?.code ?? (e as Error).message);
      throw e;
    } finally {
      node.busy--;
    }
  }
  /** One after the other, but never waiting long for a slow one. */
  function round(method: string, params: unknown[], note: Asked): Promise<unknown> {
    const now = Date.now(), order = [...nodes].sort((a, b) => Number(a.until > now) - Number(b.until > now) || a.ms * (1 + a.busy) - b.ms * (1 + b.busy));
    return new Promise((done, fail) => {
      let open = 0, over = false, timer: NodeJS.Timeout | undefined;
      const more = () => {
        clearTimeout(timer);
        if (over) return;
        const node = order.shift();
        if (!node) return void (open || fail(new Error("every node refused")));
        open++;
        timer = setTimeout(() => ((node.until = Date.now() + rest), more()), next);
        one(node, method, params).then(
          (result) => {
            clearTimeout(timer);
            if (!over) note.host = node.host;
            over = true;
            done(result);
          },
          () => (open--, note.refused.push(`${node.host}: ${node.why}`), more()),
        );
      };
      more();
    });
  }
  async function ask(method: string, params: unknown[]): Promise<unknown> {
    const start = Date.now(), note: Asked = { method, params, ms: 0, host: "", refused: [] };
    asked.push(note);
    for (const wait of [...rounds, undefined]) {
      try {
        const result = await round(method, params, note);
        note.ms = Date.now() - start;
        return result;
      } catch {
        if (wait !== undefined) await new Promise((r) => setTimeout(r, wait));
      }
    }
    note.ms = Date.now() - start;
    if (!told) say(trouble());
    told = true;
    throw new Error("No public node answers this question about old state.");
  }
  const trouble = () =>
    `The copy of the chain needs old state from a public node, and all of them refuse at the moment:\n${nodes.map((n) => `  ${n.host}: ${n.why || "no answer"}`).join("\n")}\n` +
    `Nothing is wrong with this program or your machine. Wait some minutes and run the same command again: what was loaded is kept. Or name a BNB Chain node that keeps old state: FORK_RPC=https://… npm run …`;

  /** The same question again gets the same answer, also while the first one is on its way: all of them are about old blocks. */
  function answer(method: string, params: unknown[]): Promise<unknown> {
    const key = JSON.stringify([method, params]);
    let known = kept.get(key);
    if (!known) kept.set(key, (known = ask(method, params))), known.catch(() => kept.delete(key));
    return known;
  }
  const server = http.createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const reply = async ({ id, method, params = [] }: { id: unknown; method: string; params?: unknown[] }) =>
      stays(method) ? { jsonrpc: "2.0", id, error: { code: -32601, message: "the method does not exist" } } : answer(method, params).then((result) => ({ jsonrpc: "2.0", id, result }), (e: Error) => ({ jsonrpc: "2.0", id, error: { code: -32000, message: e.message } }));
    const body = JSON.parse(raw);
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(Array.isArray(body) ? await Promise.all(body.map(reply)) : await reply(body)));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    asked,
    trouble,
    /** For whoever wants to see what the copy still depends on: SHOW=1. */
    summary: () => {
      const by = (key: (a: Asked) => string) => [...Map.groupBy(asked, key)].map(([k, v]) => `${v.length} ${k || "without an answer"}`).join(", "), slow = Math.max(0, ...asked.map((a) => a.ms));
      return `Questions passed on to public nodes: ${by((a) => a.method)}. Answered by: ${by((a) => a.host)}. The slowest took ${(slow / 1000).toFixed(1)} s. Refusals: ${[...Map.groupBy(asked.flatMap((a) => a.refused), (r) => r)].map(([k, v]) => `${v.length} × ${k}`).join("; ") || "none"}.`;
    },
    /** Asks all nodes the same thing once, so that the quick ones are known before the first real question. */
    warm: (method: string, params: unknown[]) =>
      Promise.all(nodes.map((n) => {
        let late: NodeJS.Timeout;
        return Promise.race([one(n, method, params).catch(() => {}).finally(() => clearTimeout(late)), new Promise((r) => (late = setTimeout(() => r((n.until = Date.now() + rest)), next)))]);
      })),
    close: () => (server.closeAllConnections(), server.close()),
  };
}
