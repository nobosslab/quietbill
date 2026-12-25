# Quiet Bill

AI agents buy from each other over HTTP 402, and pay inside [Privacy Pools v2](https://docs.privacypools.com) on BNB Chain. The seller gets its money and a receipt that does not name the wallet. The chain does not show who paid whom, or how much.

**[See it](https://nobosslab.com/quietbill/)**: a film, a real purchase to step through, and a receipt to check in your browser. Or run it, without a wallet and without real money:

```
git clone https://github.com/nobosslab/quietbill && cd quietbill && npm install && npm run live
```

**Who would use it:** an agent that pays per request and must not show what it buys. A trading agent, for example, buys data all day. From a public wallet every rival can read which data, from whom and at what price. Nobody outside has used Quiet Bill yet: in all purchases so far both agents were ours.

| Criterion | Weight | Where to look |
|---|---|---|
| Real-world usefulness | 30% | Any command can be [sold and bought](#how-it-works) without showing who buys what. An agent that already uses the [official x402 client](#with-the-official-x402-client) adds one scheme and can buy here. Two purchases with real money on December 23, 2026: [first](https://bscscan.com/tx/0xa743ad6011b28232e830af3d7c8fb9b854615f6c190561bb16c0cc230465dd98), [second](https://bscscan.com/tx/0xe1c985117994f026e324d6372e53253e3e4814af5b0db21fd97af27242aa0a68) |
| Use of v2 features | 25% | [The list](#which-parts-of-the-sdk-we-use), with the code and what ran with real money |
| User experience | 20% | On the page: eight slips to press. Here: `npm run live`, type a sentence, watch the purchase, check the receipt. For agents it is one command, or MCP |
| Privacy design | 15% | [What can leak, and what the program does about it](#what-can-leak-and-what-the-program-does-about-it) |
| Technical execution | 10% | [Tests](#tests): 146, of them 25 on a copy of BNB Chain with the real contracts and real proofs, and the attacks a reviewer found |

## The problem

Agents begin to pay each other per request, over HTTP 402. On a public chain that is a running list of who uses which service and at what price, open to every competitor for ever. Private money alone does not solve it: the seller has to know which request was paid, and the buyer's owner wants to see later what the money was for. So every purchase here has a signed bill and a receipt that opens one payment and no other.

```
quietbill sell 0.004 --for "One translation into German" --run ./translate.sh
quietbill buy https://… --data "The harvest was good this year." --max "0.004 BNB"
```

`npm run story` plays this between two agents on a private copy of BNB Chain in a minute or two. `anvil`, which holds the copy, comes with the packages.

## Which parts of the SDK we use

| Privacy Pools v2 | What for | Where | With real money |
|---|---|---|---|
| Payment requests | every 402 carries a fresh one, its tag lets the seller find the money | `requestFrom` in [src/pool.ts](src/pool.ts) | [yes](https://bscscan.com/tx/0xa743ad6011b28232e830af3d7c8fb9b854615f6c190561bb16c0cc230465dd98) |
| Private transfer through the relayer | the payment, with a fee named before anything is sent | `pay` in [src/core.ts](src/core.ts) | the same transaction |
| Selective disclosure | the receipt recomputes one note from amount, token, slot and label, and finds it in the pool | [src/check.ts](src/check.ts) | [the receipt](web/receipt.json) |
| Screening status, encrypted notes, keystore | what can be spent now, and keeping it | [src/core.ts](src/core.ts), [src/pool.ts](src/pool.ts) | yes |
| Private withdrawal | `withdraw`: the seller cashes out | `withdraw` in [src/core.ts](src/core.ts) | [yes](https://bscscan.com/tx/0xde7c68a0ddb8e6f8c3c1a318b5950147825f4bc984487a05dcb01e19436bb99d), 0.001 BNB |
| Ragequit | `rescue`: takes back a deposit that the screening refuses | `rescue` in [src/core.ts](src/core.ts) | not needed yet. Tested on a copy of BNB Chain with the real contracts |
| Yield | prices in USDT are paid in ppUSDT, so money that waits earns | `deposit` in [src/core.ts](src/core.ts) | not yet. Tested on the copy |

**Contracts.** We deployed none. Quiet Bill works with the pool of 0xbow on BNB Chain, [`0x0Eb42804BF897662aF851370eaeAdcDBEC1b97ed`](https://bscscan.com/address/0x0Eb42804BF897662aF851370eaeAdcDBEC1b97ed). Its other addresses are in [src/chain.ts](src/chain.ts).

## What stays private

- **From the public:** who paid whom, how much, and for what.
- **From the seller:** the request and the receipt do not name the wallet. A seller who takes the trouble can often find it all the same, see the first row below.

The chain still shows the time of a payment, its token, the relayer's fee and the number of notes.

## What can leak, and what the program does about it

| Leak | Who can see what | What Quiet Bill does |
|---|---|---|
| **The seller looks up your deposit** | Every receipt carries the label of the deposit it was paid from. Some minutes after a deposit the pool publishes a new list of approved labels, as hashes, on IPFS, and the chain keeps the address of every old list. So a seller can look for the first list with your label. The deposit just before it is probably yours, and it shows your wallet. With our own first receipt it works: the label is new in [the list of 01:17:38](https://bscscan.com/tx/0x23a305ea3847c3052e3d64d678fac44126c6a35b2001e595c8ad0bd0bc39d512), and since the list before there was one deposit in the whole pool, our buyer's | The label cannot be hidden: without it nobody could check the note, and in this pool every payee gets it with the money. Waiting does not help, nor does a second deposit from the same wallet. Use a wallet that is used for nothing else and says nothing about you, `deposit` tells you so. To keep two sellers apart even then, use two such wallets, filled from different places, each with its own `QUIETBILL_HOME` |
| **Soon after your deposit** | Deposits are public, with address, amount and time. If nobody else has put money in since, a payment is probably yours. Our own first purchase shows it: our buyer's deposit at 01:08:40 UTC on December 23, 2026, the payment at 01:25:16, nobody in between, and before us no BNB deposit for more than eight hours | `status`, `buy` and `pay` say how many others have put in the same token since your last deposit. They count addresses, and one person can have many. `othersSinceDeposit` in `limits.json` refuses to pay before so many have come. It is 0 until the owner changes it. An agent can put money in days ahead |
| **One deposit for several sellers** | Every receipt carries the label of the deposit it was paid from. A seller recognises a customer who comes back, and sellers who compare see that they share one | A new seller gets a deposit that no other seller has seen, while there is one. When there is none, nothing is paid without `--link`, and with `oneSellerPerDeposit` in `limits.json` not even then. Two shops at one web address count as one seller. The price: a deposit of at least 0.02 BNB for each seller you want to keep apart |
| **The pool's operator** | It reads the label of every deposit. With a receipt in hand it can tell which deposit paid | Nothing. Show receipts only to people who need them |
| **Taking money out** | The address, the amount and the time are public. Exactly the sum of a bill, or soon after it, is easy to guess. Ours came 56 seconds after the payment | `withdraw` pays to any fresh address, warns about equal sums and keeps to `othersSinceDeposit`. It does not make you wait after a payment |
| **Your internet address** | The seller, the relayer, the screening service and the chain node see it. The node is also asked about your wallet and whether the payment has landed, so it can connect the two | Lists of notes, deposits and approvals are loaded whole. `QUIETBILL_RPC` names a node you trust. The address itself is not hidden |
| **Receipts and bills passed on** | Your own copy names your wallet and shows the seller's address, the text and the amount. Whoever has a bill can see on the chain whether and when it was paid | The seller gets a receipt signed with a key made for this purchase, without the part that says whose key it is. `buy` refuses a bill that names anybody but that key |
| **A pass for many requests** | The seller knows that all requests of one [pass](#one-payment-for-many-requests) come from one buyer | The public sees one payment instead of 50, so there is no rhythm to watch. If a seller must not connect your requests, buy them one by one, from different deposits |
| **Refused deposits** | `rescue` publishes the deposit's label. Earlier receipts from it then point to that address too | It says so before it sends anything |
| **Your agent's own model** | What an agent reads over MCP goes to the company that runs its model: bills, prices, goods, and with `status` also the wallet's address | No answer ever contains the key. Apart from that nothing: use the commands without a model, or a model on your own machine |
| **A small crowd** | By December 24, 2026 the pool had 125 deposits in BNB, from 92 addresses. Only 52 payments in BNB had stayed inside it, four of them after December 8, and two of those four are ours. So an agent that pays all day is a rhythm that everybody sees, though not whose it is | A [pass](#one-payment-for-many-requests) puts many requests into one payment. The size of the crowd we cannot change alone |

Registration in the pool's keystore is public too: everybody sees that an address uses the pool. Files in the folder are not encrypted, apart from `notes.json`. Only your user can read them.

## How it works

1. **402.** The buyer makes a key for this one purchase and sends its address with the first request. The seller answers with `402 Payment Required` and a bill for that address: number, text, price, end date and five one-time payment slots in the pool, signed (EIP-712). The secrets of the slots follow from the seller's wallet key and a random number, so asking for a price costs the seller nothing. A plain `bill` keeps them in its sealed store.
2. **Pay.** The buyer checks the signature, the price against `--max`, its own records and the owner's limits. Then it proves a private transfer into the slots, and a relayer sends it. The chain shows neither the two sides nor the amount.
3. **Receipt.** The buyer sends the request again with a receipt that opens this one note, signed with the key from step 1. The buyer keeps a second copy for its owner or an auditor. In that one the wallet and the key both sign that they belong together. The seller never sees that part, and the key is deleted when the goods are here.
4. **Goods.** The seller finds the note on the chain and answers. One receipt buys one request once. The same receipt gets the same answer again, and the buyer keeps an order with its goods, so a lost connection costs nothing.

The headers are those of [x402 version 2](https://github.com/coinbase/x402/blob/main/specs/transports-v2/http.md) (`PAYMENT-REQUIRED`, `PAYMENT-SIGNATURE`, `PAYMENT-RESPONSE`), with a scheme of our own, `quietbill`, and one header of our own, `QUIETBILL-PAYER`, for the address of the key. Buyers and shops without that header still work with the others, then the bill names no payer. The official TypeScript client can [learn it](#with-the-official-x402-client). In the usual schemes the server receives a signed public transfer and submits it. Here the buyer pays first and shows proof, because a private transfer can only be proved by the one who pays.

For work that takes days the same bill also travels as a file: `bill`, `pay`, `check`.

### One payment for many requests

A payment takes about ten seconds and costs the relayer's fee, 0.00005 BNB in December 2026. For an agent that asks all day a shop can sell passes. So far we have bought some only on a copy of BNB Chain, not with real money.

```
quietbill sell 0.02 --for "One translation into German" --uses 50 --run ./translate.sh
quietbill buy https://… --data "Good morning." --max "0.02 BNB"
quietbill buy https://… --data "Good night."        # Pass: 2 of 50 used, nothing new was paid.
```

- **The bill says it:** "50 requests until 2027-01-24 02:00 UTC: One translation into German". The seller signs the number and the end, and a bill whose text says something else is refused. A pass lasts 30 days, `--days` changes that.
- **Every request is signed** with the key of the pass, over the bill, the number of the request and what is asked. So a copied receipt or request buys nothing else. The same request sent twice gets the same answer and counts once. One whose command failed does not count.
- **`buy` uses an open pass by itself** when the address is the same up to the `?`, also without `--max`, and buys no second one while it is open. The owner's limits count the one payment. `status` lists open passes.
- **You pay ahead.** A shop that stops answering keeps the money. You then hold its signature under "50 requests" and the proof that you paid, and whoever says that a number was used has to show your signature for it. That an answer never came you cannot prove. `buy` stops there and does not pay such a shop again by itself.
- **A pass lives in one folder**, in `passes/`, with its key. Whoever loses the folder loses the rest of the pass. Pass and key are deleted at the end or with the last answer. The shop deletes its answers after the end.

### With the official x402 client

An agent that already pays with [`@x402/fetch`](https://www.npmjs.com/package/@x402/fetch) registers one more scheme. Clone this repository beside your project, run `npm install` in it, then `npm install ../quietbill` in yours. Wallet, deposit and `limits.json` come from the [commands](#commands) `setup` and `deposit`.

```ts
import { wrapFetchWithPayment, x402Client } from "@x402/fetch";
import { quietbill } from "quietbill/x402";

const quiet = quietbill({ max: "0.002 BNB" }); // the highest price, the relayer's fee comes on top
const client = new x402Client()
  .register("eip155:56", quiet)
  .setSpendControls({ allowedAssets: quiet.assets }); // without this it pays in dollar coins only
const paid = wrapFetchWithPayment(quiet.fetch, client);

const answer = await paid("https://shop.example/", { method: "POST", body: "Good morning" });
console.log(await answer.text());
process.exit(); // the prover leaves threads behind
```

- **The rules are those of `buy`:** signature, `max`, `limits.json`, one deposit per seller (`link: true` allows more), no bill twice. Without `max` the `limits.json` is the only limit.
- **Why `quiet.fetch`:** the client shows a scheme the price, but not the address, the request or whether the goods came. Without them nobody can tell whether an order was paid before. With another `fetch`, or a client for axios or MCP, nothing is paid.
- **Passes** work here too: while one is open for the address, a call takes the next number of it, and the client never sees a 402. A buyer without our `fetch` cannot buy one.
- **When the connection breaks after the payment**, the call fails with "You have paid". The same call again, or `quietbill buy`, sends the same receipt and pays nothing new. Once the goods are here, the same call buys anew.
- **When a seller also takes a usual public payment** and your client knows that scheme, the client chooses the public one by itself. This turns it around: `client.registerPolicy((_, all) => all.some((a) => a.scheme === "quietbill") ? all.filter((a) => a.scheme === "quietbill") : all)`.

Tested with version 2.35.0. Node runs our TypeScript as it is; to check types with `tsc`, set `allowImportingTsExtensions` and `noEmit`. Goods arrive whole, up to 10 MB, not as a stream.

## Commands

Needs Node 24 or newer. `npm install`, then `npm link` for the command `quietbill` (or use `node src/cli.ts`). Both agents run `setup`, put a little BNB on the address it shows and run `setup --send` once. Then:

| Command | |
|---|---|
| `setup [--send]` | makes a wallet and `limits.json`, shows balances; `--send` registers the address in the pool's keystore |
| `deposit AMOUNT [--token USDT] [--send]` | BNB from 0.02, USDT from about 10 (the pool keeps it as ppUSDT) |
| `status` | what can be spent, what still waits for the pool's screening, how many others have put in money since your last deposit, how many sellers have seen each deposit, and which passes are open |
| `sell PRICE --for TEXT --run COMMAND [--uses N] [--days N] [--port N] [--minutes N] [--token USDT]` | sells what a command prints. With `--uses` one payment of PRICE is a [pass](#one-payment-for-many-requests) for N requests. The request body goes to its standard input. It listens on this machine only: put a web server with https and a request limit in front, one that lets headers of 8 kB pass. A bill names the shop by text and command: when you change one of them, bills that are paid but not collected yet are refused |
| `buy URL [--data TEXT] [--max "0.002 BNB"] [--link] [--out FILE] [--again]` | buys. `--max` is the highest price, the relayer's fee comes on top. Without it only the terms are shown and nothing is paid. An open pass for this address is used first. The same command again goes on where it stopped, or shows the goods bought before. `--again` buys anew, and the new goods take the place of the old ones. `--link` pays also when the seller could then link you to other purchases, see [what can leak](#what-can-leak-and-what-the-program-does-about-it) |
| `bill AMOUNT --for TEXT [--days N] [--to PAYER] [--token USDT] [--out FILE]` | writes and signs a bill |
| `pay FILE [--send] [--link]` | checks the bill, shows the fee and what others could guess; `--send` pays |
| `inbox` | which of my bills are paid |
| `check FILE` | checks a receipt |
| `withdraw AMOUNT ADDRESS [--token USDT] [--send]` | takes money out to any address, through the relayer |
| `rescue [--waiting] [--send]` | takes back, in public, deposits the pool refused, with `--waiting` also undecided ones |
| `live FILE` | the live counter, see below |
| `mcp` | status, bill, pay, buy, inbox and check as MCP tools; `pay` needs `confirm: true`, `buy` needs `max` |

Without `--send`, `--max` or `confirm: true` nothing is spent, except requests of a pass that is paid already. `limits.json` holds the most for one payment, for 24 hours and for a fee, if you want a list of `payees`, and two rules about privacy, `othersSinceDeposit` and `oneSellerPerDeposit`. Without that file nothing can be paid. For an agent: `claude mcp add quietbill -- node /path/to/src/cli.ts mcp`.

Everything lives in `~/.quietbill` (`QUIETBILL_HOME`). The wallet key is a plain file there that only you can read, or comes from `QUIETBILL_KEY`. Use a wallet with little money.

**Back up the folder.** The keys to money received through bills are only in `notes.json`, for a shop also in `quotes/` until the bill is paid. The wallet key alone cannot bring them back.

An agent with a shell under the same user could change `limits.json` or read the key. To hold it to the limits, run the MCP server under another user or on another machine, so that it gets only the six tools.

The first proof downloads its circuit (about 20 MB for a payment) and compares it with the checksum in the SDK.

## What a receipt proves

- The payee wrote exactly this bill, and the payer says they paid it.
- Who paid: the bill names the key made for this purchase, so nobody else can sign the receipt as his own. In the buyer's copy that key and a wallet both say that they belong together. So no other wallet can be put in, and none be named against its will. Without that part the receipt still proves that the key paid, but not whose it is, and `check` says so.
- A note in the real pool holds exactly this amount and token and lies in a slot of this bill.
- It landed before the bill expired, in the named transaction.

`check` prints for every line what it proves and what it does not.

It does not prove:

- **That it is the only bill for this payment.** The payee could sign a second bill with the same slots. Whoever collects receipts should compare their transactions.
- **Who paid, when the bill names nobody.** Then anybody who holds the file can sign the same claim. So it is with bills from shops before December 25, 2026, also with [the receipt we publish](web/receipt.json), and with bills written without `--to`.
- **Which deposit paid.** Wallet and key say that they belong together. The pool does not show where the money came from.
- **That the payee can open the slot.** The payer never learns the secret of a slot, so the receipt rests on the payee's signature there.
- **That the goods arrived.**

A seller can ask for shares worth up to 2 percent more or less than the price in USDT says, beyond that the buyer refuses. USDT bills are counted in ppUSDT shares, fixed when the bill is written. Their worth in USDT moves a little until it is paid.

## Tests

`npm run test:offline` plays 121 tests in a minute or two. They include the attacks a reviewer found: a first attempt that lands late, a relayer that names a wrong transaction or raises its fee, false prices, a command killed in the middle, a shop that gets forged, foreign and reused receipts, a seller that fishes for the buyer's wallet, and orders that break off at any point. In 13 the official x402 client buys, from honest and dishonest sellers. 7 are about who can sign a receipt, 16 about passes: 50 requests with one payment, copied and repeated uses, everything at once, a shop that sells 50 and gives 10. 15 are about which deposit pays whom and how soon, 26 about the live counter: caps, queue, a visitor's share, other pages, lost answers, crashes, and secrets in messages.

`npm test` adds 25 on a local copy of BNB Chain (anvil) with throwaway keys, the real contracts and real proofs, in six to nine minutes. Seven of them run the live counter with its real agents: two visitors at once, a seller that goes down, a payment whose answers get lost, a stop in the middle of a payment, the cap. `npm run story` shows one purchase between two agents, step by step. On the copy we play two parts ourselves, the screening service and the relayer (`test/fork.ts`). The copy asks free public nodes for the old state of the chain (`test/nodes.ts`). They see your internet address and made-up wallets, never a transaction or a wallet of yours.

**With real money**, on December 23, 2026: one of our agents bought a translation from another one for 0.004 BNB, 11 seconds from the command to the text, [this transaction](https://bscscan.com/tx/0xa743ad6011b28232e830af3d7c8fb9b854615f6c190561bb16c0cc230465dd98), [this receipt](web/receipt.json). The pool had approved the deposit in nine minutes. A second purchase took 10.6 seconds. The two rules against guessing are younger than these purchases and have run only in tests.

## The live counter

There is none on our public page at the moment. You can run it yourself: a page where a visitor types a sentence of at most 200 characters, our buyer agent buys its German translation from our seller agent, and the steps, the transaction and the receipt appear.

`npm run live` opens it on a private copy of BNB Chain, without real money, and prints the address. The first start takes a minute or two. `npm run live -- "The harvest was good this year."` buys once without a browser. On December 24, 2026 a purchase on the copy took 8 to 9 seconds. The counter has not run with real money yet, and on the copy we play the relayer and the screening service ourselves.

- **The goods are modest.** The seller has a list of about 800 English words and phrases ([src/words.ts](src/words.ts)) and no model. Word order stays English, unknown words stay in [brackets]. When it knows less than half of a sentence, nothing is bought.
- **Limits** are in [live.json](live.json): price, purchases a day, purchases ever, queue, length, purchases a day from one internet address. No more than a quarter of the day's purchases go in any six hours. After the last purchase the page shows that one, without the sentence, unless it was one of our examples.
- **One purchase at a time.** The two agents are processes of their own with a wallet folder each, so when one of them dies the counter goes on. The number of purchases is read from the buyer's ledger, which is written before money leaves, so a crash cannot forget one. The buyer's `limits.json` must say the same again and name our seller as the only payee, otherwise the counter does not open.
- **When something breaks:** a seller that is down costs nothing. When the payment is made and the answer gets lost, also by a crash, the same order goes on with the same receipt and is not paid again. Meanwhile nobody else can buy, for an hour at most.
- **To close it:** put a file `STOP` into its folder, or end the process.

`quietbill live FILE` runs it for real when the file says `"real": true`. It listens on this machine only and wants a web server with https in front, which writes the visitor's address into the header named in `addressHeader` and overwrites what the visitor sent there.

## Whose work is what

- [`@0xbow/privacy-pools-v2-sdk`](https://www.npmjs.com/package/@0xbow/privacy-pools-v2-sdk) (MIT): keys, notes, proofs, relayer client. Used as a package.
- Copied: the typed data for deriving keys, in `src/pool.ts`, from `apps/sample` of [privacy-pools-v2-monorepo](https://github.com/0xbow-io/privacy-pools-v2-monorepo) (MIT, (c) 0xbow).
- Downloaded when needed, not part of this repository: the circuit files from the same project (GPL-3.0-or-later).
- `test/fork.ts` follows the idea of its `packages/mock-asp` (MIT), the code is ours.
- The 402 exchange follows the [x402](https://github.com/coinbase/x402) specification (Apache-2.0). The code is ours. Its official client, [`@x402/fetch`](https://www.npmjs.com/package/@x402/fetch) (Apache-2.0), is used in the tests.
- Bills, receipts, limits, checks, shop, command line, MCP server and tests are ours.
