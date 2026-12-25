// Checks a receipt with public chain data only: no keys, no account, no Node-only imports, so a web page can run it too.
import { createPublicClient, fallback, formatUnits, http, isAddressEqual, pad, parseAbi, parseEventLogs, parseUnits, toHex } from "viem";
import type { Transport } from "viem";
import { poseidon2 } from "poseidon-lite/poseidon2";
import { poseidon4 } from "poseidon-lite/poseidon4";
import { billSigned, onKnownPool, ownerSigned, readReceipt, receiptSigned, Refusal } from "./bill.ts";
import type { PaidNote, Receipt } from "./bill.ts";
import { CHAIN_ID, POOL, RPC, RPC_OLD, symbolOf, TOKENS, units } from "./chain.ts";

export interface Line {
  id: "file" | "pool" | "payee" | "payer" | "owner" | "amount" | "price" | "slot" | "note" | "chain" | "time" | "transaction";
  /** `unknown` means the chain could not be asked. It is not a pass. */
  state: "pass" | "fail" | "unknown";
  title: string;
  detail: string;
  proves: string;
  provesNot: string;
}
export interface Result {
  ok: boolean;
  lines: Line[];
  receipt?: Receipt;
  /** Who paid, as far as a good receipt proves it. wallet: a wallet that says so itself, and the payee's bill was for its key. named: the address in
   *  the bill, nobody says whose it is. open: the bill names nobody, so whoever has the file can sign as the payer. */
  payer?: "wallet" | "named" | "open";
}

const POOL_ABI = parseAbi([
  "function commitments(uint256) view returns (uint256)",
  "function previewRedeem(uint256) view returns (uint256)",
  "event Note(bytes32 indexed hint, bytes data)",
  "event Transacted(uint256[] outputCommitments, uint256[] nullifierHashes, address indexed asset, uint256 withdrawnValue, address indexed caller)",
]);

/** The commitment formula of Privacy Pools v2. */
export const commitmentOf = (n: Pick<PaidNote, "noteAddressHash" | "tokenId" | "value" | "label">) =>
  poseidon2([poseidon4([n.noteAddressHash, n.tokenId, BigInt(n.value), 0n]), n.label]);

const day = (seconds: number | bigint) => new Date(Number(seconds) * 1000).toISOString().replace(".000Z", "Z");

/** `file` is the parsed JSON of a receipt. */
export async function check(file: unknown, options: { rpc?: string; transport?: Transport } = {}): Promise<Result> {
  const lines: Line[] = [];
  const add = (id: Line["id"], state: Line["state"] | boolean, title: string, detail: string, proves: string, provesNot: string) =>
    lines.push({ id, state: typeof state === "string" ? state : state ? "pass" : "fail", title, detail, proves, provesNot });

  let r: Receipt;
  try {
    r = readReceipt(file);
  } catch (e) {
    add("file", false, "File", e instanceof Refusal ? e.message : "The file cannot be read.", "Nothing.", "");
    return { ok: false, lines };
  }
  const { bill } = r;
  add("file", true, "File", `Receipt for bill ${bill.number}: "${bill.text}"`, "The file is complete.", "Nothing yet about its content.");

  const sameDomain = r.pool.chainId === bill.chainId && isAddressEqual(r.pool.poolAddress, bill.pool);
  add(
    "pool",
    sameDomain && onKnownPool(r.pool.chainId, r.pool.poolAddress),
    "Pool",
    `${r.pool.poolAddress} on chain ${r.pool.chainId}`,
    "The payment is claimed in the real Privacy Pools v2 pool on BNB Chain, not in a contract somebody made up.",
    "Nothing about this payment yet.",
  );
  add(
    "payee",
    await billSigned(bill),
    "Payee's signature",
    bill.payee,
    "The holder of this address wrote this bill: number, text, price, dates, and where the money must go.",
    "Who is behind the address, and whether the goods were delivered.",
  );
  const named = bill.payer;
  const right = named === undefined || isAddressEqual(named, r.payer);
  add(
    "payer",
    right && (await receiptSigned(r)),
    "Payer's signature",
    right ? r.payer : `${r.payer}, but the bill is for ${named}`,
    named
      ? "The holder of this address, the one the payee wrote the bill for, says: with this note in this transaction I paid this bill."
      : "The holder of this address says: with this note in this transaction I paid this bill.",
    named
      ? r.owner
        ? "Whose address it is: a key made for this one purchase. That is the next line."
        : "Whose address it is. If it is a key made for this one purchase, only the buyer's own copy says which wallet is behind it, and this is not that copy."
      : "That it was really them. The bill names no payer, so anybody who has this file could sign the same claim.",
  );

  if (r.owner)
    add(
      "owner",
      named !== undefined && right && (await ownerSigned(r, r.owner)),
      "Buyer's wallet",
      named ? r.owner.wallet : `${r.owner.wallet}, but the bill names no payer, so anybody could have written this part`,
      "This wallet and the key that paid both say that they belong together. So nobody can put in another wallet, or name one that does not agree.",
      "Which deposit the money came from. The pool hides that from the public.",
    );

  // The numbers of a note count only when they give its commitment. Without that they are what somebody wrote into the file.
  const sealed = r.notes.every((n) => commitmentOf(n) === BigInt(n.commitment));
  const sum = r.notes.reduce((s, n) => s + BigInt(n.value), 0n);
  const sameToken = r.notes.every((n) => isAddressEqual(n.tokenId, bill.token));
  const exact = sum === BigInt(bill.amount) && sameToken, paid = sameToken ? units(sum, bill.token) : "in another token";
  add(
    "amount",
    sealed && exact,
    "Amount",
    `The bill asks for ${units(bill.amount, bill.token)} (${bill.price}), ${sealed ? `the payment is ${paid}` : `the file says the payment is ${paid}, but the sealed note below does not hold that`}`,
    "The payment is exactly what the bill asks for, in the same token.",
    "That no other bill uses the same payment. The payee could sign two bills for it, so compare the transactions of the receipts you get.",
  );

  const slots = new Set(bill.request.noteAddressHashes.map(BigInt));
  add(
    "slot",
    sealed && r.notes.every((n) => slots.has(BigInt(n.noteAddressHash))),
    "Payee of the payment",
    sealed ? `${r.notes.length} of the ${slots.size} payment slots in the bill` : "The sealed note below does not hold the slot that the file names",
    "The money went to a slot that the payee named as theirs in the signed bill.",
    "That the payee can open the slot. Only the payee knows its secret, and a wrong slot would be the payee's own loss.",
  );
  add(
    "note",
    sealed,
    "Sealed note",
    r.notes.map((n) => n.commitment).join(", "),
    "The note on the chain can only hold this amount, this token and this slot. Any change gives another number.",
    "That the note is on the chain, that is the next line.",
  );

  // From here on the chain is asked. The pool is always the known one, whatever the file says.
  const client = createPublicClient({ transport: options.transport ?? (options.rpc ? http(options.rpc, { timeout: 15_000 }) : fallback([RPC, RPC_OLD].map((url) => http(url, { timeout: 15_000, retryCount: 1 })), { retryCount: 0 })) });
  const read = { address: POOL, abi: POOL_ABI, functionName: "commitments" } as const;
  let landed: bigint[] | undefined;
  let why = "";
  try {
    const chain = await client.getChainId();
    if (chain !== CHAIN_ID) why = `The node answers for chain ${chain}, not for BNB Chain.`;
    else landed = await Promise.all(r.notes.map((n) => client.readContract({ ...read, args: [BigInt(n.commitment)] })));
  } catch {
    why = "The node did not answer. Try again or use another one.";
  }
  if (symbolOf(bill.token) === "USDT") {
    // The shares only gain worth, so today's worth can be above the price, never below it.
    const shares = { address: TOKENS.USDT.id, abi: POOL_ABI, functionName: "previewRedeem", args: [BigInt(bill.amount)] } as const;
    const worth = landed && (await client.readContract(shares).catch(() => undefined));
    const price = parseUnits(bill.price.replace(" USDT", ""), 18);
    add(
      "price",
      !(sealed && exact) ? false : worth === undefined ? "unknown" : worth >= (price * 98n) / 100n,
      "Price",
      !(sealed && exact) ? "The payment is not what the bill asks for, see the amount above" : worth === undefined ? why || "The node did not answer. Try again or use another one." : `The bill says ${bill.price}. Its shares are worth ${Number(formatUnits(worth, 18)).toFixed(4)} USDT today`,
      "The shares in the pool are worth the price in the bill.",
      "What they were worth to the cent on the day of the payment.",
    );
  }
  const there = landed?.every((t) => t > 0n);
  const last = landed?.reduce((a, b) => (a > b ? a : b), 0n);
  add(
    "chain",
    there ?? "unknown",
    "On the chain",
    landed ? (there ? `In the pool since ${day(last!)}` : "The pool does not know this note.") : why,
    "The payment happened.",
    "That the payee still has the money. They may have spent it since.",
  );
  add(
    "time",
    there === undefined ? "unknown" : there && last! <= BigInt(bill.expiresAt),
    "In time",
    `The bill was valid until ${day(bill.expiresAt)}${there ? `, paid ${day(last!)}` : ""}`,
    "The payment landed before the bill expired.",
    "",
  );

  let found: boolean | "unknown" = "unknown";
  let detail = why || "The node did not answer. Try again or use another one.";
  if (landed) {
    try {
      const ask = (url: string) => createPublicClient({ transport: http(url, { timeout: 15_000, retryCount: 1 }) }).getTransactionReceipt({ hash: r.transaction });
      // Public nodes forget old transactions, and some then answer "none" instead of an error. That is no proof against a receipt. So RPC_OLD has
      // the last word, and for a payment of some hours ago it is asked first: a refusal by the other one would stand in red in the browser.
      const old = Date.now() / 1000 - Number(last) > 6 * 3600;
      const tx = await (options.rpc || options.transport ? client.getTransactionReceipt({ hash: r.transaction })
        : old ? ask(RPC_OLD).catch((e) => ask(RPC).catch(() => { throw e; })) : ask(RPC).catch(() => ask(RPC_OLD)));
      const logs = parseEventLogs({
        abi: POOL_ABI,
        logs: tx.logs.filter((l) => isAddressEqual(l.address, POOL)),
      });
      const outputs = new Set(logs.flatMap((l) => (l.eventName === "Transacted" ? l.args.outputCommitments : [])));
      const tag = pad(toHex(BigInt(bill.request.tag)));
      found =
        tx.status === "success" &&
        r.notes.every((n) => outputs.has(BigInt(n.commitment))) &&
        logs.some((l) => l.eventName === "Note" && l.args.hint === tag);
      detail = found ? r.transaction : "This transaction does not contain the payment for this bill.";
    } catch (e) {
      if ((e as Error).name === "TransactionReceiptNotFoundError") {
        found = false;
        detail = "The chain does not know this transaction.";
      }
    }
  }
  add(
    "transaction",
    found,
    "Transaction",
    detail,
    "This transaction made the note and carries the public tag of this bill.",
    "Who sent it: a relayer did, for the payer.",
  );

  return { ok: lines.every((l) => l.state === "pass"), lines, receipt: r, payer: named ? (r.owner ? "wallet" : "named") : "open" };
}
