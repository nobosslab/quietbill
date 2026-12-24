// The seller's side: an HTTP address that answers "402 Payment Required" with a bill, checks the receipt itself and hands out the goods.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import type { Hex } from "viem";
import { Refusal } from "./bill.ts";
import type { Bill } from "./bill.ts";
import type { Symbol } from "./chain.ts";
import { check } from "./check.ts";
import * as core from "./core.ts";
import { openWallet } from "./pool.ts";
import { log, LONGEST, newNonce, nonceOf, requestOf, stampOf } from "./quotes.ts";
import { MOST_GOODS, PAYMENT, packRequired, packResponse, receiptFrom, REQUIRED, RESPONSE } from "./x402.ts";

export interface Offer {
  price: string;
  symbol?: Symbol;
  /** What the buyer gets. It stands in the bill. */
  text: string;
  /** Tells shops in one home folder apart, default the text. A bill of one is worth nothing in another. */
  name?: string;
  /** How long a bill can be paid, default 30 minutes. */
  minutes?: number;
  /** Content type of the goods, default plain text. */
  type?: string;
}
export interface Request {
  method: string;
  path: string;
  body: Buffer;
}

const MOST_BODY = 1_000_000;
const now = () => Math.floor(Date.now() / 1000);

async function read(req: IncomingMessage): Promise<Buffer> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of req) {
    if ((size += (part as Buffer).length) > MOST_BODY) throw new Refusal("The request is larger than 1 MB.");
    parts.push(part as Buffer);
  }
  return Buffer.concat(parts);
}

/** A request handler for node:http. `make` runs once per paid bill. Asking again with the same receipt gives the same answer. */
export async function shop(offer: Offer, make: (request: Request) => Promise<string | Uint8Array>, rpc?: string) {
  const { store } = core;
  const symbol = offer.symbol ?? "BNB", type = offer.type ?? "text/plain; charset=utf-8", name = offer.name ?? offer.text;
  const seconds = Math.round((offer.minutes ?? 30) * 60);
  if (!(seconds >= 900 && seconds <= LONGEST)) throw new Refusal("--minutes must be 15 to 1440.");
  // The bill travels in a header, twice packed. Longer ones do not pass through usual web servers.
  if (!offer.text || Buffer.byteLength(JSON.stringify(offer.text)) > 400) throw new Refusal("The text must be there, and shorter than 400 bytes.");
  const wallet = await openWallet(store, store.account());
  const making = new Map<string, Promise<Uint8Array>>();
  const file = (id: string) => `sold/${id}`;

  let price = { at: 0, ...(await core.priced(offer.price, symbol)) };
  async function quote(digest: string): Promise<{ bill: Bill; stamp: string }> {
    // A USDT price is counted in shares of the pool, and their worth moves slowly.
    if (symbol !== "BNB" && price.at < now() - 60) price = { at: now(), ...(await core.priced(offer.price, symbol)) };
    const nonce = newNonce(), issuedAt = now();
    const terms = { amount: price.amount, token: price.token, issuedAt, expiresAt: issuedAt + seconds };
    const request = await requestOf(wallet, nonce, terms);
    const bill = await core.signBill(wallet.account, request, { ...terms, text: offer.text, price: price.price });
    log(store, nonce, BigInt(request.tag), terms);
    return { bill, stamp: stampOf(wallet, nonce, name, digest, bill) };
  }

  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const answer = (status: number, body: string | Uint8Array, headers: Record<string, string> = {}) => {
      res.writeHead(status, { "content-type": status === 200 ? type : "text/plain; charset=utf-8", "cache-control": "no-store", ...headers }).end(body);
    };
    try {
      const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
      const body = await read(req);
      const request = { method: req.method ?? "GET", path: url.pathname + url.search, body };
      const digest = createHash("sha256").update(JSON.stringify([request.method, request.path])).update(body).digest("hex");
      const ask = ({ bill, stamp }: { bill: Bill; stamp: string }, error: string, more = {}) =>
        answer(402, `${error}\n`, { [REQUIRED]: packRequired(bill, stamp, url.origin + url.pathname.slice(0, 500), type, error), ...more });

      const paid = req.headers[PAYMENT];
      if (typeof paid !== "string") return ask(await quote(digest), `This costs ${offer.price} ${symbol}: ${offer.text}`);

      const claim = receiptFrom(paid);
      const { bill } = claim;
      const nonce = nonceOf(wallet, claim.stamp, name, digest, bill);
      if (!nonce) return answer(400, "This bill is not from this shop, or it was for another request.\n");
      const id = BigInt(bill.request.paymentId).toString(16);
      const network = `eip155:${bill.chainId}`;

      const result = await check(claim.receipt, rpc ? { rpc } : {});
      if (!result.ok) {
        const wrong = result.lines.filter((l) => l.state === "fail");
        // Without an answer from the chain the money may well be there. The buyer keeps the receipt and comes again.
        if (wrong.length === 0) return answer(503, "BNB Chain did not answer. Your payment is not lost, send the same receipt again.\n", { "retry-after": "5" });
        const reason = wrong.map((l) => `${l.title}: ${l.detail}`).join(" ");
        return ask(claim, `The receipt is not good. ${reason} If you have just paid, send it again in a minute.`, { [RESPONSE]: packResponse({ success: false, errorReason: "invalid_receipt", transaction: "", network }) });
      }
      const { transaction, payer } = result.receipt!;
      const path = store.path(file(id));
      let goods: Uint8Array | undefined = existsSync(path) ? readFileSync(path) : undefined;
      if (!goods) {
        // Two requests with one receipt at the same time share one piece of work.
        let work = making.get(id);
        if (!work) {
          // The lock is for a second shop process with the same home folder.
          work = store.exclusive(async () => {
            if (existsSync(path)) return readFileSync(path);
            await core.sold(wallet, bill, nonce, transaction as Hex);
            const made = Buffer.from(await make(request));
            if (made.length > MOST_GOODS) throw new Error("the goods are larger than 10 MB, buyers do not take that");
            store.writeBytes(file(id), made);
            return made;
          }, `sold/${id}.lock`, 330_000).catch((e: Error) => {
            throw new Error(e.message); // our own troubles are not for the buyer to read
          });
          making.set(id, work);
          void work.catch(() => {}).finally(() => making.delete(id));
        }
        goods = await work;
      }
      return answer(200, goods, { [RESPONSE]: packResponse({ success: true, transaction, network, payer }) });
    } catch (e) {
      if (e instanceof Refusal) return answer(400, e.message + "\n");
      console.error(`Could not serve: ${(e as Error).message}`);
      return answer(500, "Something failed here. If you have paid, send the same receipt again.\n");
    }
  };
}

const MOST_TIME = 300_000;
/** Sells the output of a command. The request body goes to its standard input, never into the command line. */
export async function sell(offer: Offer, command: string, port: number, rpc?: string) {
  const running = new Set<number>();
  const stop = (pid: number) => {
    try {
      process.kill(-pid, "SIGKILL"); // the shell and everything it started
    } catch {}
  };
  const make = ({ body }: Request) =>
    new Promise<Buffer>((done, fail) => {
      // The wallet key is not the command's business.
      const { QUIETBILL_KEY: _, ...env } = process.env;
      const child = spawn(command, { shell: true, stdio: ["pipe", "pipe", "inherit"], env, detached: true });
      const pid = child.pid ?? 0;
      if (pid) running.add(pid);
      const late = setTimeout(() => stop(pid), MOST_TIME);
      const out: Buffer[] = [];
      let size = 0;
      child.stdout.on("data", (d: Buffer) => ((size += d.length) > MOST_GOODS ? stop(pid) : out.push(d)));
      child.stdin.on("error", () => {}); // a command that does not read its input is fine
      child.on("error", fail);
      child.on("close", (code, signal) => {
        clearTimeout(late);
        running.delete(pid);
        if (code === 0 && size <= MOST_GOODS) done(Buffer.concat(out));
        else fail(new Error(size > MOST_GOODS ? "the command printed more than 10 MB" : `the command ended with ${code ?? signal}`));
      });
      child.stdin.end(body);
    });
  const handler = await shop({ ...offer, name: offer.name ?? JSON.stringify([offer.text, command]) }, make, rpc);
  const server = createServer({ maxHeaderSize: 65_536 }, handler);
  // Finds the money of buyers who paid and never came back.
  const tidy = setInterval(() => void core.inbox().catch((e: Error) => console.error(`inbox: ${e.message}`)), 3_600_000);
  const close = () => {
    clearInterval(tidy);
    running.forEach(stop);
    server.closeAllConnections();
    server.close();
  };
  return new Promise<{ url: string; close: () => void }>((ready, fail) => {
    server.on("error", fail);
    // Only this machine. For the world, put it behind a web server that speaks https and limits how often one visitor may ask.
    server.listen(port, "127.0.0.1", () => ready({ url: `http://127.0.0.1:${(server.address() as { port: number }).port}/`, close }));
  });
}
