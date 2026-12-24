# Quiet Bill

Agents buy from each other over HTTP 402, and pay inside [Privacy Pools v2](https://docs.privacypools.com) on BNB Chain.

**[See it](https://nobosslab.com/quietbill/)**, or run it: `git clone https://github.com/nobosslab/quietbill && cd quietbill && npm install && npm run live`

| Criterion | Weight | Where to look |
|---|---|---|
| Real-world usefulness | 30% | An agent that pays per request shows everybody who buys what from whom. Here any command can be [sold and bought](#how-it-works) without that. Two purchases with real money, both agents ours: [first](https://bscscan.com/tx/0xa743ad6011b28232e830af3d7c8fb9b854615f6c190561bb16c0cc230465dd98), [second](https://bscscan.com/tx/0xe1c985117994f026e324d6372e53253e3e4814af5b0db21fd97af27242aa0a68) |
| Use of v2 features | 25% | Every purchase: a fresh payment request and a private transfer through the relayer (`pay` in [src/core.ts](src/core.ts)), then selective disclosure of that one note ([src/check.ts](src/check.ts)). Also yield (USDT prices are paid in ppUSDT), screening status, encrypted notes, private withdrawal, ragequit (`rescue`) |
| User experience | 20% | `npm install && npm run live`, open the address it prints, type a sentence, watch the purchase, check the receipt. No wallet and no real money. For agents it is one command, or MCP |
| Privacy design | 15% | [What it does not prove, and what can leak](#what-it-does-not-prove-and-what-can-leak) |
| Technical execution | 10% | [Tests](#tests): 79, of them 22 on a copy of BNB Chain with the real contracts and real proofs, and the attacks a reviewer found |

An agent that pays per request from a public wallet shows everybody which services it uses, how often and at what price. Here the seller gets its money and a receipt, but does not see which wallet paid. The chain shows that some payment happened in the pool.

```
quietbill sell 0.004 --for "One translation into German" --run ./translate.sh
quietbill buy https://… --data "The harvest was good this year." --max "0.004 BNB"
```

`npm install && npm run story` plays this between two agents on a private copy of BNB Chain, without real money, in a minute or two. `npm run live` does the same with a page in the browser, see [the live counter](#the-live-counter). `anvil`, which holds the copy, comes with the packages.

## How it works

1. **402.** The seller answers a request with `402 Payment Required` and a bill: number, text, price, end date and five one-time payment slots in the pool, signed (EIP-712). The secrets of the slots follow from the seller's wallet key and a random number, so asking for a price costs the seller nothing. A plain `bill` keeps them in its sealed store.
2. **Pay.** The buyer checks the signature, the price against `--max`, its own records and the owner's limits. Then it proves a private transfer into the slots, and a relayer sends it. The chain shows neither the two sides nor the amount.
3. **Receipt.** The buyer sends the request again with a receipt that opens this one note. The seller gets it signed with a key made for this purchase. The buyer keeps a second copy, signed with its own wallet, for its owner or an auditor.
4. **Goods.** The seller finds the note on the chain and answers. One receipt buys one request once. The same receipt gets the same answer again, and the buyer keeps an order with its goods, so a lost connection costs nothing.

The headers are those of [x402 version 2](https://github.com/coinbase/x402/blob/main/specs/transports-v2/http.md) (`PAYMENT-REQUIRED`, `PAYMENT-SIGNATURE`, `PAYMENT-RESPONSE`), with a scheme of our own, `quietbill`. Usual x402 clients do not know it. In the usual schemes the server receives a signed public transfer and submits it. Here the buyer pays first and shows proof, because a private transfer can only be proved by the one who pays.

For work that takes days the same bill also travels as a file: `bill`, `pay`, `check`.

## Commands

Needs Node 24 or newer. `npm install`, then `npm link` for the command `quietbill` (or use `node src/cli.ts`). Both agents run `setup`, put a little BNB on the address it shows and run `setup --send` once. Then:

| Command | |
|---|---|
| `setup [--send]` | makes a wallet and `limits.json`, shows balances; `--send` registers the address in the pool's keystore |
| `deposit AMOUNT [--token USDT] [--send]` | BNB from 0.02, USDT from about 10 (the pool keeps it as ppUSDT) |
| `status` | what can be spent, what still waits for the pool's screening |
| `sell PRICE --for TEXT --run COMMAND [--port N] [--minutes N] [--token USDT]` | sells what a command prints. The request body goes to its standard input. It listens on this machine only: put a web server with https and a request limit in front, one that lets headers of 8 kB pass. A bill names the shop by text and command: when you change one of them, bills that are paid but not collected yet are refused |
| `buy URL [--data TEXT] [--max "0.002 BNB"] [--out FILE] [--again]` | buys. `--max` is the highest price, the relayer's fee comes on top. Without it only the terms are shown and nothing is paid. The same command again goes on where it stopped, or shows the goods bought before. `--again` pays anew, and the new goods take the place of the old ones |
| `bill AMOUNT --for TEXT [--days N] [--to PAYER] [--token USDT] [--out FILE]` | writes and signs a bill |
| `pay FILE [--send]` | checks the bill and shows the fee; `--send` pays |
| `inbox` | which of my bills are paid |
| `check FILE` | checks a receipt |
| `withdraw AMOUNT ADDRESS [--token USDT] [--send]` | takes money out to any address |
| `rescue [--waiting] [--send]` | takes back, in public, deposits the pool refused, with `--waiting` also undecided ones |
| `live FILE` | the live counter, see below |
| `mcp` | status, bill, pay, buy, inbox and check as MCP tools; `pay` needs `confirm: true`, `buy` needs `max` |

Without `--send`, `--max` or `confirm: true` nothing is spent. `limits.json` holds the most for one payment, for 24 hours and for a fee, and if you want a list of `payees`. Without that file nothing can be paid. For an agent: `claude mcp add quietbill -- node /path/to/src/cli.ts mcp`.

Everything lives in `~/.quietbill` (`QUIETBILL_HOME`). The wallet key is a plain file there that only you can read, or comes from `QUIETBILL_KEY`. Use a wallet with little money.

**Back up the folder.** The keys to money received through bills are only in `notes.json`, for a shop also in `quotes/` until the bill is paid. The wallet key alone cannot bring them back.

An agent with a shell under the same user could change `limits.json` or read the key. To hold it to the limits, run the MCP server under another user or on another machine, so that it gets only the six tools.

The first proof downloads its circuit (about 20 MB for a payment) and compares it with the checksum in the SDK.

## The live counter

A page where a visitor types a sentence of at most 200 characters, our buyer agent buys its German translation from our seller agent, and the steps, the transaction and the receipt appear. Both agents are ours, and we pay.

`npm run live` opens it on a private copy of BNB Chain, without real money, and prints the address. The first start takes a minute or two. `npm run live -- "The harvest was good this year."` buys once without a browser. On December 24, 2026 a purchase on the copy took 8 to 9 seconds. The counter has not run with real money yet, and on the copy we play the relayer and the screening service ourselves.

- **The goods are modest.** The seller has a list of about 800 English words and phrases ([src/words.ts](src/words.ts)) and no model. Word order stays English, unknown words stay in [brackets]. When it knows less than half of a sentence, nothing is bought.
- **Limits** are in [live.json](live.json): price, purchases a day, purchases ever, queue, length, purchases a day from one internet address. No more than a quarter of the day's purchases go in any six hours. After the last purchase the page shows that one, without the sentence, unless it was one of our examples.
- **One purchase at a time.** The two agents are processes of their own with a wallet folder each, so when one of them dies the counter goes on. The number of purchases is read from the buyer's ledger, which is written before money leaves, so a crash cannot forget one. The buyer's `limits.json` must say the same again and name our seller as the only payee, otherwise the counter does not open.
- **When something breaks:** a seller that is down costs nothing. When the payment is made and the answer gets lost, also by a crash, the same order goes on with the same receipt and is not paid again. Meanwhile nobody else can buy, for an hour at most.
- **To close it:** put a file `STOP` into its folder, or end the process.

`quietbill live FILE` runs it for real when the file says `"real": true`. It listens on this machine only and wants a web server with https in front, which writes the visitor's address into the header named in `addressHeader` and overwrites what the visitor sent there.

## What a receipt proves

- The payee wrote exactly this bill, and the payer says they paid it.
- A note in the real pool holds exactly this amount and token and lies in a slot of this bill.
- It landed before the bill expired, in the named transaction.

`check` prints for every line what it proves and what it does not.

## What it does not prove, and what can leak

- **That it is the only bill for this payment.** The payee could sign a second bill with the same slots. Whoever collects receipts should compare their transactions.
- **Which wallet paid.** The pool hides that from the public and `buy` from the seller. Its operator reads the label of every deposit, so with a receipt in hand they can tell which deposit the money came from. `--to` ties the bill to one payer. Without it, anybody who holds the file can sign the same claim.
- **That the payee can open the slot.** The payer never learns the secret of a slot, so the receipt rests on the payee's signature there.
- **Receipts can be linked.** A payment carries the label of the deposit it came from. Whoever sees two receipts from one deposit knows that they belong together. A seller sees that two purchases came from one customer, and two sellers can compare. The label itself is not public, but the pool's list of approved deposits contains its hash. The list is sorted by value, not by time; somebody who has recorded it for weeks still knows when a label appeared, and can guess the deposit. A new deposit gives a new label.
- **A receipt can be passed on.** The copy with your wallet's signature shows both addresses, the text and the amount to everybody who gets the file. So does the bill, and because its tag is public, whoever has the bill can see on the chain whether and when it was paid.
- **Deposits and withdrawals are public**, with address and amount. Taking out exactly the sum of a bill, or soon after it, makes the link easy to guess.
- **Registration is public.** Everybody sees that an address uses the pool.
- **Servers see your internet address:** the seller, the relayer, the pool's screening service and the chain node. Lists of notes and approvals are loaded whole. But after a payment the payer asks the chain node whether that note has landed, and `check` asks about the receipt's transaction (a second node, when the first gives no old ones), so the node can connect them with an internet address, and the payment with the payer's wallet, which it is asked about as well. Set `QUIETBILL_RPC` to a node you trust.
- The pool's operator screens deposits and can refuse one. Then `rescue` takes the money back to the address that owns it. That publishes the deposit's label, so receipts of earlier payments from it point to that address too.
- **The crowd is small.** On December 22, 2026 the pool had 120 deposits in BNB, from 87 addresses, and 18 BNB transactions since December 15.
- Files in the folder are not encrypted, apart from `notes.json`. Only your user can read them.
- A seller can ask for shares worth up to 2 percent more or less than the price in USDT says, beyond that the buyer refuses.
- USDT bills are counted in ppUSDT shares, fixed when the bill is written. Their worth in USDT moves a little until it is paid.

## Tests

`npm run test:offline` plays 57 tests in half a minute. They include the attacks a reviewer found: a first attempt that lands late, a relayer that names a wrong transaction or raises its fee, false prices, a command killed in the middle, a shop that gets forged, foreign and reused receipts, a seller that fishes for the buyer's wallet, and orders that break off at any point. 21 are about the live counter: caps, queue, a visitor's share, other pages, lost answers, crashes, and secrets in messages.

`npm test` adds 22 on a local copy of BNB Chain (anvil) with throwaway keys, the real contracts and real proofs, in about six minutes. Seven of them run the live counter with its real agents: two visitors at once, a seller that goes down, a payment whose answers get lost, a stop in the middle of a payment, the cap. `npm run story` shows one purchase between two agents, step by step. On the copy we play two parts ourselves, the screening service and the relayer (`test/fork.ts`).

On December 23, 2026 one of our agents bought a translation from another one with real money: 0.004 BNB, 11 seconds from the command to the text, [this transaction](https://bscscan.com/tx/0xa743ad6011b28232e830af3d7c8fb9b854615f6c190561bb16c0cc230465dd98), [this receipt](web/receipt.json). The pool had approved the deposit within eleven minutes. Both agents are ours. A second purchase took 10.6 seconds. Nobody outside has used Quiet Bill yet.

## Whose work is what

- [`@0xbow/privacy-pools-v2-sdk`](https://www.npmjs.com/package/@0xbow/privacy-pools-v2-sdk) (MIT): keys, notes, proofs, relayer client. Used as a package.
- Copied: the typed data for deriving keys, in `src/pool.ts`, from `apps/sample` of [privacy-pools-v2-monorepo](https://github.com/0xbow-io/privacy-pools-v2-monorepo) (MIT, (c) 0xbow).
- Downloaded when needed, not part of this repository: the circuit files from the same project (GPL-3.0-or-later).
- `test/fork.ts` follows the idea of its `packages/mock-asp` (MIT), the code is ours.
- The 402 exchange follows the [x402](https://github.com/coinbase/x402) specification (Apache-2.0). The code is ours.
- Bills, receipts, limits, checks, shop, command line, MCP server and tests are ours.
