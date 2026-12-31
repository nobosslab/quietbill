// QUIETBILL_PROXY=nym hides the internet address. So everything is asked through the mixnet, no connection leaves the machine past it, and without it nothing goes out.
// Offline: a stand-in plays Nym's library and writes down what it is asked for. The real mixnet is measured in docs/routing.md.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const root = mkdtempSync(join(tmpdir(), "quietbill-mixnet-")), src = join(import.meta.dirname, "../src"), log = join(root, "log"), stub = join(root, "nym.mjs"), spy = join(root, "spy.mjs");
after(() => rmSync(root, { recursive: true, force: true }));
writeFileSync(stub, `import { appendFileSync } from "node:fs";
const say = (what) => appendFileSync(${JSON.stringify(log)}, what + "\\n");
export async function setupMixTunnel() { say("open"); if (process.env.NYM_DOWN) throw new Error("no gateway"); }
export async function mixFetch(input, init) {
  say("asked " + new URL(input.url ?? input).host);
  return /eth_chainId/.test(init?.body) ? Response.json({ jsonrpc: "2.0", id: 1, result: "0x38" }) : new Response("no", { status: 404 });
}`);
/** Puts the stand-in in the place of the library, and writes down where the process connects to, whatever library asks. */
writeFileSync(spy, `import net from "node:net"; import { registerHooks } from "node:module"; import { appendFileSync } from "node:fs"; import { pathToFileURL } from "node:url";
registerHooks({ resolve: (name, context, next) => name === "@nymproject/mix-fetch" ? { url: pathToFileURL(${JSON.stringify(stub)}).href, shortCircuit: true } : next(name, context) });
const real = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...a) { const o = [a[0]].flat()[0] ?? {}; if (!o.path) appendFileSync(${JSON.stringify(log)}, "SOCKET " + o.host + ":" + o.port + "\\n"); return real.apply(this, a); };`);
const run = (env: NodeJS.ProcessEnv, ...args: string[]) =>
  new Promise<{ code: number; out: string; log: string[] }>((done) => {
    rmSync(log, { force: true });
    execFile(process.execPath, ["--import", spy, ...args], { env: { PATH: process.env.PATH, QUIETBILL_HOME: join(root, "home"), QUIETBILL_PROXY: "nym", ...env }, timeout: 60_000 }, (e, out, err) =>
      done({ code: e ? Number(e.code ?? 99) : 0, out: out + err, log: existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [] }));
  });
const cli = join(src, "cli.ts"), sockets = (lines: string[]) => lines.filter((l) => l.startsWith("SOCKET"));

test("with the mixnet every request goes through it, and none past it", async () => {
  const [checked, bought] = [await run({}, cli, "check", join(import.meta.dirname, "../web/agent-receipt.json")), await run({}, cli, "buy", "https://shop.example/", "--data", "CAKE")];
  assert.match(checked.out, /NOT CHECKED TO THE END/);
  assert.deepEqual([sockets(checked.log), checked.log.includes("asked bsc-rpc.publicnode.com"), checked.log.includes("asked bsc-dataseed.bnbchain.org")], [[], true, true]);
  assert.deepEqual([bought.code, sockets(bought.log), bought.log.includes("asked shop.example")], [1, [], true], bought.out);
});
test("when the mixnet does not open the command tries another way, then stops, and nothing goes out", async () => {
  const down = await run({ NYM_DOWN: "1", QUIETBILL_NYM_TRY: "3" }, cli, "buy", "https://shop.example/");
  assert.deepEqual([down.code, down.log], [1, ["open", "open"]], down.out);
  assert.match(down.out, /Trying another one\.\n.*Nothing was asked for or paid/s);
});
test("a connection that forgets the mixnet is refused, whatever library makes it", async () => {
  const file = join(root, "ways.mjs");
  writeFileSync(file, `import net from "node:net"; import tls from "node:tls"; import http from "node:http"; import https from "node:https"; import http2 from "node:http2"; import { createServer } from "node:http";
const direct = globalThis.fetch;
await (await import(${JSON.stringify(join(src, "mixnet.ts"))})).throughMixnet();
const event = (make) => new Promise((ok, no) => { const s = make(); s.on("error", no); s.on("connect", ok); s.on("response", ok); });
const ways = {
  net: () => event(() => net.connect(443, "node.example")), tls: () => event(() => tls.connect({ host: "node.example", port: 443 })), socket: () => event(() => new net.Socket().connect(443, "node.example")),
  http: () => event(() => http.get("http://node.example")), https: () => event(() => https.get("https://node.example")), http2: () => event(() => http2.connect("https://node.example")),
  fetch: () => direct("https://node.example"), websocket: () => new Promise((ok, no) => { const s = new WebSocket("wss://node.example"); s.onopen = ok; s.onerror = () => no(Error("Refused")); }),
};
for (const [name, way] of Object.entries(ways)) console.log(name, await way().then(() => "GOT OUT", (e) => /Refused/.test(e.message + e.cause?.message) ? "refused" : "?? " + e.message));
const server = createServer((_, r) => r.end("here")); await new Promise((r) => server.listen(0, "127.0.0.1", r));
console.log("this machine", await (await fetch("http://127.0.0.1:" + server.address().port)).text());
process.exit(0);`);
  const { out, log } = await run({}, file);
  assert.equal(out.trim(), ["net", "tls", "socket", "http", "https", "http2", "fetch", "websocket"].map((w) => `${w} refused`).join("\n") + "\nthis machine here", out);
  assert.deepEqual(sockets(log).filter((l) => !l.includes("127.0.0.1")), []);
});
test("cloudflared would go past the mixnet, so the seller's tunnel is refused with it", async () => {
  const { code, out, log } = await run({}, cli, "sell", "0.001", "--for", "x", "--run", "cat", "--tunnel");
  assert.deepEqual([code, log], [1, []], out);
  assert.match(out, /would show your internet address/);
});
test("the counter's agents are programs of their own, so live is refused with the mixnet", async () => {
  const { code, out, log } = await run({}, cli, "live", "live.json");
  assert.deepEqual([code, log], [1, []], out);
  assert.match(out, /would go past the mixnet/);
});
