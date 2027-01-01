// "Step through a real purchase": eight slips, one open at a time. What a slip says about the chain is looked up here, in the visitor's browser.
// The words and the receipt are ours. Every number of a line comes from the answer of a public node, or the line says "Not known".
import { createPublicClient, custom, formatUnits, http, isAddressEqual, parseAbi, parseEventLogs } from "viem";
import type { Hex, Transport } from "viem";
import { poseidon1 } from "poseidon-lite/poseidon1";
import type { Receipt } from "../src/bill.ts";
import { check } from "../src/check.ts";
import type { Line, Result } from "../src/check.ts";
import { ENTRYPOINT, RELAY, RPC, RPC_OLD, TOKENS } from "../src/chain.ts";

/** From the pool's public list, compared with the chain on December 24, 2026. The transaction of the payment is in the receipt. */
const DEPOSIT = "0x274ba9fc6c8df54c20c467c37e10588db9c73ec59f7b0003edc201c158dc0d86", WITHDRAWAL = "0xde7c68a0ddb8e6f8c3c1a318b5950147825f4bc984487a05dcb01e19436bb99d";
/** The first list of approved deposits with ours in it. Its text lies on IPFS, we compared it on December 24, 2026. */
const LIST = "0x23a305ea3847c3052e3d64d678fac44126c6a35b2001e595c8ad0bd0bc39d512";
/** Later that day: the rest of the seller's money and the rest of the buyer's. */
const RESTS = ["0xa15aa03683a31f58e28060a07820cde4dbc8380cfce1c420eb1db2f37717af08", "0x52699f8f8739e485f63fdba55a697aa792e28bc6add50c41b4bba2ccdf1c1945"] as const;
const SCREENING = "https://api-v2.0xbow.io";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
export const el = (tag: string, className = "", text = "") => Object.assign(document.createElement(tag), { className, textContent: text });

// ---- one line of a result, here and in the checker ----

type State = Line["state"] | "leak";
const WORDS: Record<State, string> = { pass: "Right", fail: "Wrong", unknown: "Not known", leak: "Leak" };
export function lineOf(l: Pick<Line, "title" | "detail" | "proves" | "provesNot"> & { state: State }, short = false) {
  const line = el("div", `line ${l.state}`), text = el("div"), first = el("p");
  first.append(el("strong", "", l.title), " ", el("code", "", l.detail));
  text.append(first);
  if (l.state === "leak") text.append(el("p", "", l.proves));
  else if (l.state === "pass") {
    if (!short) text.append(el("p", "", `Proves: ${l.proves}`));
    if (l.provesNot) text.append(el("p", "", `Does not prove: ${l.provesNot}`));
  }
  line.append(el("b", "", WORDS[l.state]), text);
  return line;
}

// ---- the chain ----

/** The node that still has old transactions is asked first. The other one refuses them, and a browser writes every refusal down as an error. */
const transport = custom(
  {
    async request({ method, params }: { method: string; params?: unknown }) {
      let none = false, last: unknown;
      for (const url of [RPC_OLD, RPC]) {
        try {
          const answer = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: params ?? [] }), signal: AbortSignal.timeout(15_000) });
          const { result, error } = await answer.json();
          if (error) throw Error(error.message);
          if (result !== null && result !== undefined) return result;
          none = true; // this one does not know it, perhaps the other one does
        } catch (e) {
          last = e;
        }
      }
      if (none) return null;
      throw last;
    },
  },
  { retryCount: 0 },
);
const ABI = parseAbi([
  "event LeavesInserted(uint256[] newLeaves, uint256 root, uint256 startIndex)",
  "event Note(bytes32 indexed hint, bytes data)",
  "event Transfer(address indexed from, address indexed to, uint256 value)",
  "event Transacted(uint256[] outputCommitments, uint256[] nullifierHashes, address indexed asset, uint256 withdrawnValue, address indexed caller)",
  "event Relayed(address indexed asset, address indexed recipient, uint256 recipientAmount, address indexed feeRecipient, uint256 fee, uint256 gasFunding)",
]);
function reader(via: Transport) {
  const client = createPublicClient({ transport: via });
  return async (hash: Hex) => {
    const [receipt, tx] = await Promise.all([client.getTransactionReceipt({ hash }), client.getTransaction({ hash })]);
    const block = await client.getBlock({ blockNumber: receipt.blockNumber });
    return { receipt, tx, block, at: Number(block.timestamp), events: parseEventLogs({ abi: ABI, logs: receipt.logs }) };
  };
}
const look = reader(transport);
// For the December 25 comparison, ask only the node that still serves this transaction.
export const readArchive = reader(http(RPC_OLD, { retryCount: 0, timeout: 12_000 }));
/** Asked once. After a failure the next press asks again. */
const once = <T>(ask: () => Promise<T>) => {
  let going: Promise<T> | undefined;
  return () => (going ??= ask().catch((e) => ((going = undefined), Promise.reject(e))));
};
const file = (name: string) => once(async () => {
  const answer = await fetch(name);
  if (!answer.ok) throw Error(name);
  return answer.json();
});
const ours: () => Promise<Receipt> = file("receipt.json");
const recording: () => Promise<{ parts: { command: string; out: [number, string][] }[] }> = file("take.json");
let whole: Promise<Result> | undefined;
/** All lines of our receipt, by src/check.ts. While the chain did not answer, the next slip asks again. */
const checked = async () => {
  const result = await (whole ??= ours().then((r) => check(r)));
  if (result.lines.some((l) => l.state === "unknown")) whole = undefined;
  return result;
};
const payment = once(async () => look((await ours()).transaction)), deposit = once(() => look(DEPOSIT)), withdrawal = once(() => look(WITHDRAWAL)), list = once(() => look(LIST)), rests = once(() => Promise.all(RESTS.map(look)));

// ---- what each slip looks up ----

const bnb = (v: bigint) => `${Number(formatUnits(v, 18)).toFixed(9).replace(/\.?0+$/, "")} BNB`;
const clock = (seconds: number) => new Date(seconds * 1000).toISOString().slice(11, 19);
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
/** Lines of the check. What each of them does not prove stands in the full check below, here only for the payer: that one surprises most. */
const pick = async (...ids: Line["id"][]) => {
  const { lines } = await checked();
  return ids.flatMap((id) => lines.filter((l) => l.id === id)).map((l) => lineOf({ ...l, provesNot: l.id === "payer" ? l.provesNot : "" }, true));
};
/** The wallet that bought. In receipts since December 25 the payer is a key made for the purchase, and the wallet stands in the owner's part. */
const buyerOf = (r: Receipt) => r.owner?.wallet ?? r.payer;
const line = (state: State, title: string, detail: string, proves = "", provesNot = "") => lineOf({ state, title, detail, proves, provesNot }, true);

const LOOKUPS: Record<string, () => Promise<HTMLElement[]>> = {
  async deposit() {
    const [r, put, out] = await Promise.all([ours(), deposit(), list()]);
    const gap = out.at - put.at, sameWallet = isAddressEqual(put.receipt.from, buyerOf(r));
    return [
      line(sameWallet ? "leak" : "unknown", "The deposit", `${clock(put.at)}, ${bnb(put.tx.value)} from ${short(put.receipt.from)}`, "The same wallet signed the receipt that we publish. A deposit is public, for every user of this pool."),
      line("pass", "The list", `${clock(out.at)}, ${Math.floor(gap / 60)} minutes and ${gap % 60} seconds later`, "", "That our deposit is in it. The list itself is on IPFS, and we looked."),
    ];
  },
  bill: () => pick("payee"),
  terms: () => pick("pool"),
  async payment() {
    const [r, paid, put, lines] = await Promise.all([ours(), payment(), deposit(), pick("transaction", "time")]);
    const moved = paid.events.find((e) => e.eventName === "Transacted")!.args;
    const everything = (paid.tx.input + paid.receipt.logs.map((l) => l.data + l.topics.join("")).join("") + paid.receipt.from + paid.receipt.to).toLowerCase();
    const bytes = (paid.tx.input.length - 2) / 2 + paid.receipt.logs.reduce((n, l) => n + (l.data.length - 2) / 2 + l.topics.length * 32, 0);
    const words: [string, string][] = [["the payer's wallet", buyerOf(r).slice(2)], ["the seller's address", r.bill.payee.slice(2)], ["the amount", BigInt(r.bill.amount).toString(16)]];
    const found = words.filter(([, w]) => everything.includes(w.toLowerCase())).map(([name]) => name);
    const gap = paid.at - put.at, sameWallet = isAddressEqual(put.receipt.from, buyerOf(r));
    return [
      ...lines,
      line("pass", "Written there", `${bnb(moved.withdrawnValue)} for the relayer, ${moved.nullifierHashes.length} note used up, ${moved.outputCommitments.length} new ones`),
      line(found.length ? "fail" : "pass", "Not written there", found.length ? `found: ${found.join(", ")}` : `We searched its ${bytes} bytes, input and events, for both wallets and the amount. None of them is there.`, "", "That nobody can guess. See the next line."),
      line(sameWallet ? "leak" : "unknown", "The deposit before it", `${clock(put.at)}, ${bnb(put.tx.value)} from ${short(put.receipt.from)}`, `${Math.floor(gap / 60)} minutes and ${gap % 60} seconds before the payment, by the wallet that signed our receipt. Nobody else had put in BNB for hours, so whoever guesses "the last deposit" finds our buyer.`),
    ];
  },
  async receipt() {
    const [r, lines] = await Promise.all([ours(), pick("payer", "amount", "slot", "note")]);
    // The screening service answers for the hash of a label.
    const status = await fetch(`${SCREENING}/labels/${poseidon1([BigInt(r.notes[0]!.label)])}/status`).then((a) => a.json()).then((a) => String(a.status), () => undefined);
    return [...lines, line(status === "approved" ? "pass" : "unknown", "Deposit approved", status ? `The pool's screening says: ${status.slice(0, 20)}` : "The pool's screening did not answer.", "", "Which deposit it was. The pool's operator knows, and the seller can look it up: see the deposit label example on the main page.")];
  },
  async withdrawal() {
    const [r, out, paid, both] = await Promise.all([ours(), withdrawal(), payment(), rests()]);
    const relayed = ({ receipt }: typeof out) => parseEventLogs({ abi: ABI, eventName: "Relayed", logs: receipt.logs.filter((l) => isAddressEqual(l.address, RELAY)) })[0]!.args;
    const sent = relayed(out), [one, two] = both.map(relayed), onePocket = isAddressEqual(one!.recipient, two!.recipient);
    const home = isAddressEqual(sent.recipient, r.bill.payee);
    return [
      line(home ? "pass" : "fail", "Paid out", `${bnb(sent.recipientAmount)} to ${short(sent.recipient)}, ${bnb(sent.fee)} for the relayer`),
      line("leak", "Too soon", `${out.at - paid.at} seconds after the payment`, "It was a test. In earnest: wait, and take out another sum than the bill's."),
      line(onePocket ? "leak" : "unknown", "Into one pocket", `${both.map((b) => clock(b.at)).join(" and ")}, ${bnb(one!.recipientAmount)} and ${bnb(two!.recipientAmount)} to ${short(two!.recipient)}`, "That afternoon we took out what was left of both agents, a second apart, to one address: our buyer's wallet. Whoever adds up the sums can tie the two together."),
    ];
  },
};
const nice = (v: unknown) => JSON.stringify(v, (_, x) => (typeof x === "bigint" ? String(x) : x), 2);
const chainText = async (get: typeof payment) => {
  const { receipt: { transactionHash, from, to, status, gasUsed }, tx, at, events } = await get();
  return nice({ transaction: transactionHash, time: new Date(at * 1000).toISOString(), from, to, status, gasUsed, inputBytes: (tx.input.length - 2) / 2, events: events.map((e) => ({ [e.eventName]: e.args })) });
};
const spoken = async (n: number) => {
  const { command, out } = (await recording()).parts[n]!;
  return `$ ${command}\n\n${out.map(([, text]) => text).join("").trim()}\n\n(after ${(out.at(-1)![0] / 1000).toFixed(1)} seconds)`;
};
const RAW: Record<string, () => Promise<string>> = {
  bill: async () => nice((await ours()).bill),
  receipt: async () => nice(await ours()),
  refusal: () => spoken(2),
  second: () => spoken(3),
  payment: () => chainText(payment),
  deposit: () => chainText(deposit),
  withdrawal: () => chainText(withdrawal),
};

// ---- the slips ----

const calm = () => (matchMedia("(prefers-reduced-motion:reduce)").matches ? "auto" : "smooth") as ScrollBehavior;
async function ask(box: HTMLElement) {
  box.replaceChildren(el("p", "asking", "Asking BNB Chain…"));
  const lines = await LOOKUPS[box.dataset.live!]!().catch(() => [line("unknown", "BNB Chain", "The public nodes did not answer.")]);
  box.replaceChildren(...lines);
  if (lines.some((l) => l.classList.contains("unknown"))) box.append(Object.assign(el("button", "dark", "Ask again"), { type: "button", onclick: () => void ask(box) }));
}

const NAMES = ["the deposit", "the request", "the bill", "the checks", "the payment", "the receipt", "the goods", "cashing out"];
export function steps() {
  const slips = [...document.querySelectorAll<HTMLElement>("#walk > li")], heads = slips.map((s) => s.querySelector<HTMLButtonElement>("h3 button")!);
  const asked = new Set<HTMLElement>();
  function open(n: number, go = true) {
    slips.forEach((slip, i) => {
      slip.classList.toggle("shut", i !== n);
      heads[i]!.setAttribute("aria-expanded", String(i === n));
      slip.querySelector<HTMLElement>(".body")!.hidden = i !== n;
    });
    const slip = slips[n];
    if (!slip) return;
    slip.classList.add("seen");
    const box = slip.querySelector<HTMLElement>("[data-live]");
    if (box && !asked.has(box)) asked.add(box), void ask(box);
    if (go) heads[n]!.focus({ preventScroll: true }), slip.scrollIntoView({ block: "start", behavior: calm() });
  }
  heads.forEach((head, i) => {
    head.onclick = () => (head.getAttribute("aria-expanded") === "true" ? open(-1, false) : open(i));
    if (i + 1 < slips.length) {
      const row = el("p", "row"), next = Object.assign(el("button", "dark next", `Next: ${NAMES[i + 1]}`), { type: "button", onclick: () => open(i + 1) });
      row.append(next);
      slips[i]!.querySelector(".body")!.append(row);
    }
  });
  $("walk").onkeydown = (e) => {
    const at = heads.indexOf(e.target as HTMLButtonElement), to = at + (e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0);
    if (at < 0 || to === at || !heads[to]) return;
    e.preventDefault();
    heads[to].focus();
  };
  for (const d of document.querySelectorAll<HTMLDetailsElement>("details[data-raw]")) {
    d.ontoggle = async () => {
      const pre = d.querySelector("pre")!;
      if (!d.open || pre.textContent) return;
      const text = await RAW[d.dataset.raw!]!().catch(() => "");
      pre.textContent = text;
      pre.dataset.none = "It did not load. Close this and open it again.";
    };
  }
  /** Links such as #step-4, from this page and from elsewhere. */
  const linked = (hash: string) => slips.findIndex((s) => `#${s.id}` === hash);
  document.addEventListener("click", (e) => {
    const n = linked((e.target as HTMLElement).closest?.("a")?.getAttribute("href") ?? "");
    if (n >= 0) e.preventDefault(), history.replaceState(null, "", `#${slips[n]!.id}`), open(n);
  });
  const first = linked(location.hash);
  // The story begins with the request. What came before it waits on top, shut.
  open(first < 0 ? 1 : first, first >= 0);

  window.addEventListener("hashchange", () => {
    const n = linked(location.hash);
    if (n >= 0) open(n);
  });
}

export function mountCount() {
  $("count-it").onclick = count;
}

// ---- the largest leak, counted by the visitor ----

interface Put { txHash: string; depositAddress: string; depositedValue: string; blockTimestamp: string; asset: string }
async function count() {
  const button = $<HTMLButtonElement>("count-it"), out = $("counted");
  button.disabled = true;
  out.replaceChildren(el("p", "", "Loading the list, about 0.4 MB…"));
  try {
    const answer = await fetch(`${SCREENING}/56/public/event-snapshot/payload?entrypoint=${ENTRYPOINT}`, { signal: AbortSignal.timeout(60_000) });
    const puts = ((await answer.json()).deposits as Put[]).filter((d) => isAddressEqual(d.asset as Hex, TOKENS.BNB.id)).map((d) => ({ ...d, at: Date.parse(d.blockTimestamp) / 1000 })).sort((a, b) => a.at - b.at);
    const mine = puts.findIndex((d) => d.txHash === DEPOSIT), paid = (await payment()).at;
    if (mine < 1) throw Error("our deposit is not in the list");
    const between = puts.filter((d, i) => i > mine && d.at < paid).length, since = puts.length - mine - 1, next = puts.slice(mine + 1).find((d) => d.at > paid);
    const alone = puts.slice(1).filter((d, i) => d.at - puts[i]!.at > 3600).length;
    const when = (s: number) => new Date(s * 1000).toISOString().slice(5, 19).replace("T", " "), sheet = el("div", "sheet white");
    const rows: [string, string, string][] = [
      [when(puts[mine - 1]!.at), "Somebody else puts in BNB", ""],
      [when(puts[mine]!.at), `Our buyer puts in ${bnb(BigInt(puts[mine]!.depositedValue))}`, "us"],
      [when(paid), `Our purchase. Other deposits in between: ${between}`, "us"],
      ...(next ? ([[when(next.at), "Somebody else puts in BNB", ""]] as [string, string, string][]) : []),
    ];
    for (const [time, what, who] of rows) {
      const row = el("div", `line ${who}`);
      row.append(el("b", "", time), el("p", "", what));
      sheet.append(row);
    }
    sheet.append(el("p", "sum-up", `We count ${since} BNB deposits after ours. The pool has ${puts.length} deposits in BNB, and after ${alone} of ${puts.length - 1} no other one came within an hour.`));
    out.replaceChildren(sheet);
    button.hidden = true;
  } catch {
    out.replaceChildren(el("p", "", "The pool's list did not load. Try again."));
    button.disabled = false;
  }
}
