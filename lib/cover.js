export const LABEL_NOTICE = "The seller sees the deposit label and can often match it to the wallet that funded the deposit.";
const same = (a, b) => a.toLowerCase() === b.toLowerCase();
/** Counted from the LAST deposit of this wallet, not from the one that pays: whoever watches sees addresses, not labels, and guesses the
 *  address that came last. So an old deposit is no cover when a new one has just gone in. One address counts once, however often it comes. */
export function coverOf(list, mine, token) {
    if (!list)
        return { why: "unknown" };
    const notes = new Set(mine.notes.map((n) => BigInt(n.commitment)));
    const own = (d) => same(d.by, mine.address) || notes.has(d.commitment);
    const there = list.filter((d) => same(d.token, token) && !d.left).sort((a, b) => a.block - b.block || a.index - b.index);
    const last = there.findLastIndex(own);
    return last < 0 ? { why: "none" } : { others: new Set(there.slice(last + 1).map((d) => d.by.toLowerCase())).size };
}
/** All names of one seller. A shop that writes every bill with a new wallet is still one seller, and so is a wallet with two shops. */
function namesOf(lines) {
    const of = new Map();
    for (const { to, shop } of lines) {
        const all = new Set([to.toLowerCase(), ...(shop ? [shop] : [])].flatMap((name) => [...(of.get(name) ?? [name])]));
        for (const name of all)
            of.set(name, all);
    }
    return ({ to }) => of.get(to.toLowerCase());
}
/** Who has seen the label of a deposit. A payment that was started counts: it may have arrived. */
export function seenBy(ledger, list, mine, seller) {
    const bills = ledger.filter((e) => e.kind === "bill"), names = namesOf([...bills, ...(seller ? [seller] : [])]);
    const deposits = list && new Set(list.map((d) => d.commitment)), used = new Set(ledger.flatMap((e) => (e.inputs ?? []).map(BigInt)));
    return (label) => {
        const has = (n) => BigInt(n.label) === BigInt(label), notes = mine.notes.filter(has);
        const paid = new Set(bills.filter((e) => (e.outputs ?? []).some(has)).map(names)), here = seller !== undefined && paid.delete(names(seller));
        const also = notes.some((n) => n.received) || (deposits && !notes.some((n) => deposits.has(BigInt(n.commitment)))) ? "customer" : notes.some((n) => n.status === "SPENT" && !used.has(BigInt(n.commitment))) ? "gap" : undefined;
        const moved = here && !bills.some((e) => same(e.to, seller.to) && (e.outputs ?? []).some(has));
        return { here, ...(moved ? { moved } : {}), sellers: paid.size, others: paid.size + (also ? 1 : 0), ...(also ? { also } : {}), ...(also === "customer" ? { named: true } : {}) };
    };
}
// ---- in words ----
const many = (n, one, more) => (n === 1 ? `1 ${one}` : `${n} ${more}`);
/** With fewer than this the sentence says so. */
const FEW = 5;
export function timeInWords({ others, why }, symbol) {
    if (why === "unknown")
        return `The pool's public list cannot be read now, so nobody can say how many others have put in ${symbol} since your last deposit.`;
    if (others === undefined)
        return `You have put in no ${symbol} yourself, so there is no deposit of yours to guess from.`;
    if (others === 0)
        return `Since your last deposit nobody else has put in ${symbol}: whoever watches the pool can guess that a payment now is yours.`;
    return `Since your last deposit ${others < FEW ? "only " : ""}${many(others, "other has", "others have")} put in ${symbol}${others < FEW ? ": whoever watches the pool can still guess that a payment now is yours" : ""}.`;
}
/** For `status`, where no seller is in question. */
export function seenInWords({ sellers, also }) {
    const who = sellers === 0 ? "No seller has seen this deposit." : `${many(sellers, "seller has", "sellers have")} seen this deposit.`;
    if (also === "customer")
        return `This money came from somebody who paid you and can recognise it.${sellers ? ` ${who}` : ""}`;
    return also === "gap" ? `${who} A part of it was spent without a line in payments.json, so somebody else may know it.` : who;
}
/** For a payment: who knows the deposit it would come from. */
function labelInWords(k) {
    if (k.also === "customer")
        return `The money came from somebody who paid you${k.sellers ? `, and ${many(k.sellers, "other seller has", "other sellers have")} seen it` : ""}: they may recognise the label if this seller shows the receipt.`;
    if (k.sellers)
        return `${many(k.sellers, "other seller has", "other sellers have")} seen the deposit it comes from. Sellers who compare labels can link payments from the same deposit.`;
    if (k.also === "gap")
        return "A part of the deposit it comes from was spent without a line in payments.json, so somebody else may know it.";
    if (k.moved)
        return "Only this web address has seen the deposit it comes from, but then with another wallet. If that was another seller, the two can link payments from this deposit.";
    return k.here ? "Only this seller has seen the deposit it comes from." : "No seller has seen the deposit it comes from.";
}
/** What a payment with these notes tells, and in `ask` what of it is new to this seller. That needs a yes. */
export function told(notes, known, cover, symbol) {
    const labels = [...new Map(notes.map((n) => [BigInt(n.label), n.label])).values()].map(known);
    const fresh = labels.filter((k) => !k.here && k.others > 0);
    const joined = labels.length > 1 ? `Not enough approved money in one deposit: this payment joins ${labels.length} of them, and the seller sees both the payment and the link between deposits.` : "";
    const words = labels.length === 1 ? labelInWords(labels[0]) : [joined, ...fresh.map(labelInWords)].join(" ");
    return { privacy: `${LABEL_NOTICE} ${timeInWords(cover, symbol)} ${words}`, ...(joined || fresh.length ? { ask: words } : {}) };
}
