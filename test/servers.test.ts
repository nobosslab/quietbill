// The public chain node refuses everything for some seconds now and then. What then goes to the second one, and what never does.
import assert from "node:assert/strict";
import { test } from "node:test";
import { POOL, RPC, RPC_OLD } from "../src/chain.ts";

/** Plays all servers: `says` answers with a status, or 200 and "0x7". */
async function asked(env: Record<string, string>, says: (host: string) => number, run: (p: typeof import("../src/pool.ts")) => Promise<unknown>) {
  const real = globalThis.fetch, before = { ...process.env }, hosts: string[] = [];
  Object.assign(process.env, env);
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input), status = says(url.host), body = init?.body ? JSON.parse(String(init.body)) : {};
    hosts.push(`${body.method ?? "GET"} ${url.host}`);
    return status === 200 ? Response.json({ jsonrpc: "2.0", id: body.id, result: "0x7" }) : new Response("<html>no</html>", { status });
  }) as typeof fetch;
  try {
    const got = await run(await import(`../src/pool.ts?${Math.random()}`)).catch((e: Error) => e);
    return { got, hosts: [...new Set(hosts)] };
  } finally {
    globalThis.fetch = real;
    for (const k of Object.keys(env)) k in before ? (process.env[k] = before[k]!) : delete process.env[k];
  }
}
const first = new URL(RPC).host, second = new URL(RPC_OLD).host, down = (host: string) => (host === first ? 403 : 200);

test("a node that refuses is replaced for single questions, not for the events", async () => {
  assert.deepEqual(await asked({}, down, (p) => p.chainClient().getBalance({ address: POOL })), { got: 7n, hosts: [`eth_getBalance ${first}`, `eth_getBalance ${second}`] });
  for (const ask of ["getBlockNumber", "getLogs"] as const) {
    const { got, hosts } = await asked({}, down, (p) => p.chainClient()[ask]() as Promise<unknown>);
    assert.ok(got instanceof Error && hosts.every((h) => h.endsWith(first)), `${ask}: ${hosts}`);
  }
});
test("the owner's own node is the only one that is asked", async () => {
  const { got, hosts } = await asked({ QUIETBILL_RPC: "https://mine.example" }, () => 403, (p) => p.chainClient().getBalance({ address: POOL }));
  assert.ok(got instanceof Error);
  assert.deepEqual(hosts, ["eth_getBalance mine.example"]);
});
test("a relayer that turns the address away is named, and with a proxy the way out too", async () => {
  const no = async (env: Record<string, string>) => String((await asked(env, () => 403, (p) => p.relayer())).got);
  assert.match(await no({}), /refuses this internet address \(403\)\. Nothing was sent\.$/);
  assert.match(await no({ QUIETBILL_PROXY: "http://127.0.0.1:9080" }), /Nothing was sent\. .*try another port/);
  assert.match(String((await asked({}, () => 500, (p) => p.relayer())).got), /does not answer/);
});
