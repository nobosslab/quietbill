// Only our published buyer's copy gets the extra public read. Other receipts keep the usual checks.
import type { Receipt } from "../src/bill.ts";
import type { readArchive } from "./steps.ts";

const sale = "0x1d653a50e8e4836bccb60a50ff88e1feb55f378e3b8f4860a790fd9a6fa32052";

export function ourQuote(r: Receipt) {
  return r.transaction.toLowerCase() === sale && r.bill.number === "QB-6NQQXV" && r.bill.price === "0.02 USDT" &&
    r.pool.chainId === 56 && r.owner !== undefined && r.notes.length === 1;
}

const same = (a: string | null, b: string) => a?.toLowerCase() === b.toLowerCase();
const textHex = (s: string) => Array.from(new TextEncoder().encode(s), b => b.toString(16).padStart(2, "0")).join("");

// check() has already verified the signed receipt. Match the second read to it before describing the fee or missing fields.
export function publicRecord(r: Receipt, { receipt, tx, block, events }: Awaited<ReturnType<typeof readArchive>>) {
  const { bill } = r, pool = r.pool.poolAddress, note = r.notes[0]!;
  if (!ourQuote(r) || tx.chainId !== r.pool.chainId || tx.hash !== sale || receipt.transactionHash !== sale || tx.value !== 0n ||
      receipt.status !== "success" || !same(tx.from, receipt.from) || !same(receipt.to, pool) || !same(tx.to, pool) ||
      !block.hash || receipt.blockHash !== block.hash || tx.blockHash !== block.hash ||
      receipt.blockNumber !== block.number || tx.blockNumber !== block.number ||
      tx.transactionIndex !== receipt.transactionIndex || block.transactions[receipt.transactionIndex] !== sale ||
      block.timestamp < BigInt(bill.issuedAt) || block.timestamp > BigInt(bill.expiresAt) ||
      receipt.logs.some(l => l.removed || l.transactionHash !== sale || l.blockHash !== block.hash || l.blockNumber !== block.number)) return;

  const moves = events.filter(e => e.eventName === "Transacted" && same(e.address, pool));
  const fees = events.filter(e => e.eventName === "Transfer" && same(e.address, bill.token));
  const notes = events.filter(e => e.eventName === "Note" && same(e.address, pool));
  const tagged = notes.find(e => e.eventName === "Note" && same(e.args.hint, bill.request.tag));
  const move = moves[0], fee = fees[0];
  if (tagged?.eventName !== "Note" || moves.length !== 1 || move?.eventName !== "Transacted" || fees.length !== 1 || fee?.eventName !== "Transfer") return;
  const { asset, caller, withdrawnValue, outputCommitments, nullifierHashes } = move.args;
  // This payment emitted a Note for each output. A partial set cannot support a claim about missing fields.
  if (events.length !== receipt.logs.length || notes.length !== outputCommitments.length ||
      !events.some(e => e.eventName === "LeavesInserted" && same(e.address, pool))) return;
  const paid = outputCommitments.find(value => value === BigInt(note.commitment));
  if (!same(asset, bill.token) || !same(caller, tx.from) || !same(fee.args.from, pool) || !same(fee.args.to, tx.from) ||
      fee.args.value !== withdrawnValue || paid === undefined) return;
  const tag = tagged.args.hint, sealed = "0x" + paid.toString(16).padStart(64, "0");
  if (![tag, sealed].every(word => tx.input.toLowerCase().includes(word.slice(2).toLowerCase()))) return;

  // Look for literal values, not just field names. Check each field separately, including the addresses outside the call.
  const data = [tx.input, ...receipt.logs.flatMap(l => [l.data, ...l.topics])];
  const fields = [...data, tx.from, tx.to!, ...receipt.logs.map(l => l.address)].map(s => s.slice(2).toLowerCase());
  const privateValues = [r.owner!.wallet, r.payer, bill.payee, note.label].flatMap(s => [s.slice(2).toLowerCase(), textHex(s)]);
  privateValues.push(textHex(bill.number), textHex(bill.text), textHex("0.02"), BigInt(bill.amount).toString(16),
    (20_000_000_000_000_000n).toString(16)); // 0.02 USDT in base units, distinct from the ppUSDT shares
  if (privateValues.some(value => fields.some(field => field.includes(value)))) return;
  return {
    transaction: tx.hash, block: block.number, at: Number(block.timestamp), from: tx.from, to: tx.to!, asset,
    value: tx.value, gas: receipt.gasUsed * receipt.effectiveGasPrice, fee: withdrawnValue,
    spent: nullifierHashes.length, made: outputCommitments.length, tag, sealed,
    bytes: data.reduce((n, s) => n + (s.length - 2) / 2, 0),
  };
}
