// Shops on the pretend pool of fake.ts, honest ones and others, for the tests of both kinds of buyers.
import { after, beforeEach } from "node:test";
import { createServer } from "node:http";
import type { RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { E15, hash, home, land, ledger, note, outputsOf, reset, w } from "./fake.ts";
const { shop } = await import("../src/sell.ts");
const { packRequired, PAYMENT, REQUIRED } = await import("../src/x402.ts");

let n = 1;
export const honest = async (p: any) => { const tx = hash(++n + 500); land(tx, outputsOf(p), p.recipient.hint); return { spentNullifiersConfirmed: true, txReceipt: { txHash: tx } }; };
export const closers: (() => void)[] = [];
beforeEach(() => { reset(); w.notes = [1, 2, 3].map((i) => note(20n * E15, i)); w.relay = honest; for (const d of ["orders", "passes", "sold", "quotes", "bills.json"]) rmSync(join(home, d), { recursive: true, force: true }); });
after(() => { closers.forEach((c) => c()); rmSync(home, { recursive: true, force: true }); });

export async function serve(handler: RequestListener, path = "/turn") {
  const server = createServer({ maxHeaderSize: 65_536 }, handler);
  server.keepAliveTimeout = 120_000; // on a slow machine a test pays longer than the usual five seconds
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  closers.push(() => (server.closeAllConnections(), server.close()));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`;
}
/** A shop that turns text around, and counts how often it had to work. */
export async function open(price = "0.002", extra = {}) {
  let worked = 0;
  return { url: await serve(await shop({ price, text: "Turn a text around", ...extra }, async ({ body }) => (worked++, [...body.toString()].reverse().join("")), "http://fake")), worked: () => worked };
}
/** A seller that sends this bill and then does what the test wants. */
export const seller = (bill: () => any, paid: RequestListener = (_, res) => void res.end("ok")) =>
  serve((req, res) => (req.headers[PAYMENT] ? paid(req, res) : void res.writeHead(402, { [REQUIRED]: packRequired(bill(), "s", "http://x/", "text/plain", "pay") }).end()));
/** Runs `during` while the network looks the way `wrap` makes it. */
export async function network<T>(wrap: (real: typeof fetch, u: any, o: any) => Promise<Response>, during: () => Promise<T>): Promise<T> {
  const real = globalThis.fetch;
  globalThis.fetch = ((u: any, o: any) => wrap(real, u, o)) as typeof fetch;
  try { return await during(); } finally { globalThis.fetch = real; }
}
export const payments = () => ledger().length;
