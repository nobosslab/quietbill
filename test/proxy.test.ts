// QUIETBILL_PROXY hides the internet address. So with it every connection goes to the proxy, and when the proxy is gone nothing goes out at all.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { proxied } from "../src/proxy.ts";

const root = mkdtempSync(join(tmpdir(), "quietbill-proxy-")), cli = join(import.meta.dirname, "../src/cli.ts"), log = join(root, "sockets");
/** Writes down where the process connects to, whatever library asks. */
const spy = join(root, "spy.mjs");
writeFileSync(spy, `import net from "node:net"; import { appendFileSync } from "node:fs";
const real = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...a) { const o = [a[0]].flat()[0] ?? {}; if (!o.path) appendFileSync(${JSON.stringify(log)}, (o.host ?? "localhost") + ":" + o.port + "\\n"); return real.apply(this, a); };`);
const run = (proxy: string, ...args: string[]) =>
  new Promise<{ code: number; out: string; sockets: string[] }>((done) => {
    rmSync(log, { force: true });
    execFile(process.execPath, ["--import", spy, cli, ...args], { env: { PATH: process.env.PATH, QUIETBILL_HOME: join(root, "home"), QUIETBILL_PROXY: proxy }, timeout: 60_000 }, (e, out, err) =>
      done({ code: e ? Number(e.code ?? 99) : 0, out: out + err, sockets: existsSync(log) ? [...new Set(readFileSync(log, "utf8").trim().split("\n"))] : [] }));
  });

test("every connection goes to the proxy, and it never becomes a direct one", async () => {
  const asked = new Set<string>(), proxy = createServer().on("connect", (req, socket) => (asked.add(req.url!), socket.end("HTTP/1.1 502 no\r\n\r\n")));
  await new Promise<void>((r) => proxy.listen(0, "127.0.0.1", r));
  const at = `127.0.0.1:${(proxy.address() as AddressInfo).port}`;
  try {
    const checked = await run(`http://${at}`, "check", join(import.meta.dirname, "../web/agent-receipt.json"));
    assert.match(checked.out, /NOT CHECKED TO THE END/);
    assert.deepEqual([checked.sockets, asked.has("bsc-rpc.publicnode.com:443")], [[at], true]);
    asked.clear();
    const bought = await run(`http://${at}`, "buy", "https://shop.example/", "--data", "CAKE");
    assert.deepEqual([bought.code, bought.sockets, asked.has("shop.example:443")], [1, [at], true], bought.out);
  } finally {
    proxy.close();
  }
  const dead = await run(`http://${at}`, "buy", "https://shop.example/");
  assert.deepEqual([dead.code, dead.sockets], [1, [at]], dead.out);
});
test("a proxy that Node cannot use is refused, and a program of one's own is told what to set", async () => {
  for (const wrong of ["socks5://127.0.0.1:9050", "127.0.0.1:9080", "http://a b"]) assert.throws(() => proxied({ QUIETBILL_PROXY: wrong }), /must be like/);
  assert.equal(proxied({}), undefined);
  assert.equal(proxied({ QUIETBILL_PROXY: "http://p:1", ...proxied({ QUIETBILL_PROXY: "http://p:1" }) }), undefined);
  process.env.QUIETBILL_PROXY = "http://127.0.0.1:1";
  try {
    const { quietbill } = await import("../src/x402-client.ts");
    assert.throws(() => quietbill({ max: "0.002 BNB" }), /NODE_USE_ENV_PROXY=1 HTTPS_PROXY=http:\/\/127\.0\.0\.1:1/);
  } finally {
    delete process.env.QUIETBILL_PROXY;
  }
  rmSync(root, { recursive: true, force: true });
});
