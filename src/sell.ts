// The seller's side: an HTTP address that answers "402 Payment Required" with a bill, checks the receipt itself and hands out the goods.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { getAddress, isAddress, isAddressEqual, zeroAddress } from "viem";
import type { Address, Hex } from "viem";
import { billSigned, MOST_USES, passWords, Refusal, useSigned } from "./bill.ts";
import type { Bill } from "./bill.ts";
import type { Symbol } from "./chain.ts";
import { check } from "./check.ts";
import * as core from "./core.ts";
import { openWallet } from "./pool.ts";
import { log, LONGEST, newNonce, nonceOf, requestOf, stampOf } from "./quotes.ts";
import { MOST_GOODS, PAYER, PAYMENT, packRequired, packResponse, receiptFrom, requestHash, REQUIRED, RESPONSE, sha256 } from "./x402.ts";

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
  /** Where buyers find it, like "https://shop.example". Behind a web server only its owner knows. It goes into every 402. */
  url?: string | (() => string | undefined);
  /** Sells passes: one payment for so many requests. */
  uses?: number;
  /** How long a pass lasts, default 30 days. */
  days?: number;
}
export interface Request {
  method: string;
  path: string;
  body: Buffer;
}

const MOST_BODY = 1_000_000;
const DAY = 86_400;
/** What the shop keeps of a pass until it ends: which numbers were used for which request, signed by the buyer, and the answers. */
const PASS = /^[0-9a-f]+\.pass$/;
interface Used {
  request: Hex;
  /** The buyer's. Whoever says that a number was used has to show it. */
  signature: Hex;
  at: number;
}
const now = () => Math.floor(Date.now() / 1000);

/** Passes that have ended go, with all their answers. An hour later than that, because somebody may still be at work on the last one. */
export function tidyPasses(store = core.store) {
  if (!existsSync(store.path("sold"))) return;
  for (const dir of readdirSync(store.path("sold"))) {
    if (!PASS.test(dir)) continue;
    const pass = store.read<{ until: number } | null>(`sold/${dir}/pass.json`, null);
    if (pass && pass.until + 3600 < now()) rmSync(store.path("sold", dir), { recursive: true, force: true });
  }
}
/** The address of the buyer's key for this purchase, when he sends one. */
function payerIn(req: IncomingMessage): Address | undefined {
  const said = req.headers[PAYER];
  if (said === undefined) return undefined;
  if (typeof said !== "string" || !isAddress(said, { strict: false }) || BigInt(said) === BigInt(zeroAddress)) throw new Refusal(`The header ${PAYER} is not an address.`);
  return getAddress(said);
}
/** The work itself failed, so the number it was for is free again. */
class NotCounted extends Error {}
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
  const { uses } = offer, lasts = Math.round((offer.days ?? 30) * DAY);
  if (uses !== undefined && !(Number.isInteger(uses) && uses >= 2 && uses <= MOST_USES)) throw new Refusal(`--uses must be 2 to ${MOST_USES}.`);
  if (uses !== undefined && !(lasts >= DAY && lasts <= 365 * DAY)) throw new Refusal("--days must be 1 to 365.");
  if (!/^[\w.+-]+\/[\w.+-]+(; ?[\w-]+=[\w-]+)*$/.test(type)) throw new Refusal('--type must be a content type like "application/json".');
  if (typeof offer.url === "string" && !/^https?:\/\/[^/?#@\s]+$/.test(offer.url)) throw new Refusal('--url must be like "https://shop.example", without a path.');
  const textOf = (until: number) => (uses === undefined ? offer.text : passWords(uses, until) + offer.text);
  // The bill travels in a header, twice packed. Longer ones do not pass through usual web servers.
  if (!offer.text || Buffer.byteLength(JSON.stringify(textOf(now()))) > 400) throw new Refusal(`The text must be there, and shorter than ${uses === undefined ? 400 : 340} bytes.`);
  const wallet = await openWallet(store, store.account());
  const making = new Map<string, Promise<Uint8Array>>(), using = new Map<string, Promise<Uint8Array | Used>>(), proving = new Map<string, ReturnType<typeof check>>();
  tidyPasses(store);
  const file = (id: string) => `sold/${id}`;

  let price = { at: 0, ...(await core.priced(offer.price, symbol)) };
  /** Two askers who need the same thing at the same time share one piece of work. */
  function shared<T>(all: Map<string, Promise<T>>, key: string, start: () => Promise<T>): Promise<T> {
    let work = all.get(key);
    if (!work) {
      all.set(key, (work = start()));
      void work.catch(() => {}).finally(() => all.delete(key));
    }
    return work;
  }
  async function quote(digest: string, payer?: Address): Promise<{ bill: Bill; stamp: string }> {
    // A USDT price is counted in shares of the pool, and their worth moves slowly.
    if (symbol !== "BNB" && price.at < now() - 60) price = { at: now(), ...(await core.priced(offer.price, symbol)) };
    const nonce = newNonce(), issuedAt = now();
    const terms = { amount: price.amount, token: price.token, issuedAt, expiresAt: issuedAt + seconds };
    const request = await requestOf(wallet, nonce, terms);
    const until = issuedAt + lasts;
    const bill = await core.signBill(wallet.account, request, { ...terms, text: textOf(until), price: price.price, ...(payer ? { payer } : {}), ...(uses === undefined ? {} : { uses, usesUntil: until }) });
    log(store, nonce, BigInt(request.tag), terms);
    return { bill, stamp: stampOf(wallet, nonce, name, uses === undefined ? digest : "pass", bill) };
  }
  /** One request out of a pass. Each number has a lock and a line of its own, and there are only so many numbers: so nothing has to be added up, and
   *  requests with different numbers do not wait for each other. A number belongs to the first request that comes with it, unless its work fails. */
  const useOf = (id: string, number: number, mine: Omit<Used, "at">, request: Request) =>
    shared(using, `${id}/${number}/${mine.request}`, () => store.exclusive<Uint8Array | Used>(async () => {
      const line = `${file(id)}.pass/${number}.json`, goods = `${file(id)}.pass/${number}.goods`;
      const used = store.read<Used | null>(line, null);
      if (used && used.request !== mine.request) return used;
      if (used && existsSync(store.path(goods))) return readFileSync(store.path(goods));
      store.write(line, { ...mine, at: now() } satisfies Used);
      try {
        const made = Buffer.from(await make(request));
        if (made.length > MOST_GOODS) throw new Error("the goods are larger than 10 MB, buyers do not take that");
        store.writeBytes(goods, made);
        return made;
      } catch (e) {
        store.remove(goods);
        store.remove(line); // not counted
        throw new NotCounted((e as Error).message);
      }
    }, `${file(id)}.pass/${number}.lock`, 330_000));

  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const answer = (status: number, body: string | Uint8Array, headers: Record<string, string> = {}) => {
      res.writeHead(status, { "content-type": status === 200 ? type : "text/plain; charset=utf-8", "cache-control": "no-store", ...headers }).end(body);
    };
    try {
      const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
      const body = await read(req);
      const request = { method: req.method ?? "GET", path: url.pathname + url.search, body };
      const digest = createHash("sha256").update(JSON.stringify([request.method, request.path])).update(body).digest("hex");
      const asked = requestHash(request.method, request.path, sha256(body)); // what a use of a pass is signed for
      const ask = ({ bill, stamp }: { bill: Bill; stamp: string }, error: string, more = {}, help = "") =>
        answer(402, `${error}${help}\n`, { [REQUIRED]: packRequired(bill, stamp, ((typeof offer.url === "function" ? offer.url() : offer.url) ?? url.origin) + url.pathname.slice(0, 500), type, error), ...more });

      const paid = req.headers[PAYMENT];
      const forSale = uses === undefined ? `This costs ${offer.price} ${symbol}: ${offer.text}` : `One payment of ${offer.price} ${symbol} buys ${uses} requests: ${offer.text}`;
      if (typeof paid !== "string") {
        const payer = payerIn(req);
        // Without a key that signs every request a pass would belong to whoever sees it. A buyer of the version before gets these words, and pays nothing.
        if (uses !== undefined && !payer) return answer(400, `${forSale}. For a pass the shop needs the address of a key made for it, in the header ${PAYER}. A newer Quiet Bill sends it.\n`);
        // Explain this offer in the body only. Keep the 402 header and the signed terms unchanged.
        const client = "\nUse the Quiet Bill CLI or an x402 client with the quietbill scheme. Clients limited to exact or upto cannot pay.";
        const shares = symbol === "USDT" ? "\nThe price is in USDT. The USDT value of a ppUSDT share changes, so each bill fixes its own share amount in PAYMENT-REQUIRED (18 decimals)." : "";
        return ask(await quote(digest, payer), forSale, {}, client + shares);
      }

      const claim = receiptFrom(paid);
      const { bill, use } = claim;
      const nonce = nonceOf(wallet, claim.stamp, name, bill.uses === undefined ? digest : "pass", bill);
      if (!nonce) return answer(400, "This bill is not from this shop, or it was for another request.\n");
      const id = BigInt(bill.request.paymentId).toString(16);
      const network = `eip155:${bill.chainId}`;

      const pass = bill.uses === undefined ? undefined : `${file(id)}.pass/pass.json`, prove = () => check(claim.receipt, rpc ? { rpc } : {});
      if (pass) {
        if (!use) return answer(400, "This receipt is for a pass. Every request out of it needs a number and a signature by the key that paid.\n");
        // The bill comes from the buyer, and what follows trusts its numbers also when the chain is not asked again.
        if (!(await billSigned(bill)) || !isAddressEqual(bill.payee, wallet.account.address)) return answer(400, "Somebody changed this bill.\n");
        if (!(await useSigned(bill, use.number, asked, use.signature))) return answer(400, "This use of the pass is not signed by the key that paid, or it was signed for another request.\n");
        const over = now() >= bill.usesUntil! ? "This pass has ended." : use.number > bill.uses! ? `This pass was for ${bill.uses} requests.` : undefined;
        if (over) return ask(await quote(digest, payerIn(req) ?? bill.payer), `${over} ${forSale}`, { [RESPONSE]: packResponse({ success: false, errorReason: "pass_over", transaction: "", network }) });
      }
      const known = pass ? store.read<{ bill: Hex; until: number; transaction: Hex } | null>(pass, null) : null;
      if (known?.bill === bill.signature) return await fromPass(known.transaction);

      const result = await (pass ? shared(proving, `${id} ${claim.receipt.signature}`, prove) : prove());
      if (!result.ok) {
        const wrong = result.lines.filter((l) => l.state === "fail");
        // Without an answer from the chain the money may well be there. The buyer keeps the receipt and comes again.
        if (wrong.length === 0) return answer(503, "BNB Chain did not answer. Your payment is not lost, send the same receipt again.\n", { "retry-after": "5" });
        const reason = wrong.map((l) => `${l.title}: ${l.detail}`).join(" ");
        return ask(claim, `The receipt is not good. ${reason} If you have just paid, send it again in a minute.`, { [RESPONSE]: packResponse({ success: false, errorReason: "invalid_receipt", transaction: "", network }) });
      }
      const { transaction, payer } = result.receipt!;
      if (pass) {
        await core.sold(wallet, bill, nonce, transaction as Hex);
        store.write(pass, { bill: bill.signature, until: bill.usesUntil!, transaction });
        tidyPasses(store);
        return await fromPass(transaction as Hex);
      }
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

      async function fromPass(transaction: Hex) {
        const { number, signature } = use!, of = { transaction, network, payer: bill.payer! };
        const got = await useOf(id, number, { request: asked, signature }, request).catch((e: Error) => {
          if (e instanceof NotCounted) return e;
          throw new Error(e.message); // our own troubles are not for the buyer to read
        });
        if (got instanceof Error) {
          console.error(`Could not serve: ${got.message}`);
          return answer(500, `Something failed here. This request was not counted, number ${number} of the pass is still free.\n`, { [RESPONSE]: packResponse({ success: false, errorReason: "work_failed", ...of }) });
        }
        if (got instanceof Uint8Array) return answer(200, got, { [RESPONSE]: packResponse({ success: true, ...of }) });
        return answer(409, `Number ${number} of this pass was used for another request.\n`, { [RESPONSE]: packResponse({ success: false, errorReason: "use_taken", ...of, use: { request: got.request, signature: got.signature } }) });
      }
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
  const tidy = setInterval(() => void Promise.resolve().then(() => tidyPasses()).then(() => core.inbox()).catch((e: Error) => console.error(`inbox: ${e.message}`)), 3_600_000);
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
