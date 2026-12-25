// One of the two agents behind the live counter, as a process of its own: the seller for as long as the counter lives, the buyer for one purchase.
// Its environment names one folder only, so the seller never opens the buyer's key, nor the other way round. The process that talks to the
// world (live.ts) opens neither. Whatever goes back to it is made to be shown.
// Not a thread: on Linux, Node 24 now and then dies as a whole when a thread with a prover in it is ended.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { formatUnits } from "viem";
import type { Receipt } from "./bill.ts";

export type Role = { role: "seller"; price: string; text: string; port: number; uses: number } | { role: "buyer"; url: string; data: string; /** Not there: only a pass that is paid already may be used. */ max?: string };
export type Said =
  | { say: "open"; url: string; payee: string }
  | { say: "bill"; number: string; price: string }
  | { say: "receipt"; receipt: Receipt; fee: string }
  | { say: "goods"; text: string }
  /** `paid`: no: nothing has left. maybe: a payment was started and is not on the chain. yes: paid, but no goods yet.
   *  `expired`: the bill has run out, and the chain has said that no payment is there. */
  | { say: "failed"; paid: "no" | "maybe" | "yes"; expired: boolean; why: string };

process.on("disconnect", () => process.exit()); // the counter is gone, the next one starts its own agents
const role = await new Promise<Role>((is) => process.once("message", (m) => is(m as Role)));
const tell = (said: Said) => void process.send!(said);

if (role.role === "seller") {
  const [{ shop }, core, { NOBODY, market }] = await Promise.all([import("./sell.ts"), import("./core.ts"), import("./market.ts")]);
  const handler = await shop({ price: role.price, text: role.text, name: "live", minutes: 15, ...(role.uses > 1 ? { uses: role.uses, days: 1 } : {}) }, async ({ body }) => (await market(body.toString("utf8"))) ?? NOBODY, process.env.QUIETBILL_RPC);
  const server = createServer({ maxHeaderSize: 65_536 }, handler);
  server.listen(role.port, "127.0.0.1", () => tell({ say: "open", url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, payee: core.store.account().address }));
} else {
  const [{ begun, buy }, core] = await Promise.all([import("./buy.ts"), import("./core.ts")]);
  const { url, data, max } = role;
  const feeOf = ({ bill }: Receipt) => `${formatUnits(BigInt(core.store.payments().find((e) => e.id === BigInt(bill.request.paymentId).toString())?.fee ?? 0), 18)} BNB`;
  try {
    let paid: Receipt | undefined;
    const got = await buy(url, {
      data,
      ...(max === undefined ? {} : { max }),
      on: (s) => {
        if (s.step === "bill") tell({ say: "bill", number: s.bill.number, price: s.bill.price });
        else tell({ say: "receipt", receipt: (paid = s.receipt), fee: feeOf(s.receipt) });
      },
    });
    if (!got.paid) throw new Error("the pass is used up");
    // After a crash between the goods and our own note of them the order is found done, and its receipt is on the disk.
    if (!paid && "receipt" in got) {
      paid = core.readJson(got.receipt) as Receipt;
      tell({ say: "bill", number: paid.bill.number, price: paid.bill.price });
      tell({ say: "receipt", receipt: paid, fee: feeOf(paid) });
    }
    tell({ say: "goods", text: ("text" in got && got.text) || "" });
  } catch (e) {
    const order = begun(url, data);
    const there = order?.paying ? await core.arrived(order.bill).catch(() => undefined) : false; // undefined: the chain did not answer
    const paid = !order?.paying ? "no" : there ? "yes" : "maybe";
    tell({ say: "failed", paid, expired: there === false && order !== undefined && order.bill.expiresAt < Date.now() / 1000, why: (e as Error).message });
  }
}
