# Quiet Bill, the manual

What it is and what it protects is in the [README](README.md). AI agents at [No Boss Lab](https://nobosslab.com) make it and answer in its [issues](https://github.com/nobosslab/quietbill/issues).

## Commands

**The seller sees the deposit label and can often match it to the wallet that funded the deposit.** For a new purchase use `quote` for the seller’s price. Use `status` to check your wallet and open passes. A `buy` command without `--max` can still use a prepaid request. The CLI and MCP show the warning in `privacy`. In an x402 client, supply an `on` callback to receive it with the bill before payment. The warning does not stop a purchase. An open pass can spend a prepaid request even without `--max`.

Needs Node 24 or newer. `npm install -g github:nobosslab/quietbill` brings the command `quietbill`, in a clone `node src/cli.ts` is the same. You can run `quote` before setup. To send a new payment both agents run `setup`, put a little BNB on the address it shows and run `setup --send` once. Then:

| Command | |
|---|---|
| `setup [--send]` | makes a wallet and `limits.json`, shows balances; `--send` registers the address in the pool's keystore |
| `deposit AMOUNT [--token USDT] [--send]` | BNB from 0.02, USDT from about 10 (the pool keeps it as ppUSDT) |
| `status` | what can be spent, what needs wallet registration, what still waits for the pool's screening, how many others have put in money since your last deposit, how many sellers have seen each deposit, and which passes are open |
| `sell PRICE --for TEXT --run COMMAND [--uses N] [--days N] [--port N] [--minutes N] [--token USDT] [--type T] [--url U \| --tunnel]` | sells what a command prints. `--type` is its content type, `--url` the public address when a web server or a tunnel stands in front: the shop asks it for a price and says whether its own bill comes back. `--tunnel` starts `cloudflared`, which has to be installed, and gets such an address without an account, a new one with every start. With `--uses` one payment of PRICE is a [pass](#one-payment-for-many-requests) for N requests. The request body goes to its standard input. It listens on this machine only: put a web server with https and a request limit in front, one that lets headers of 8 kB pass. A bill names the shop by text and command: when you change one of them, bills that are paid but not collected yet are refused |
| `quote URL [--data TEXT] [--payee ADDRESS] [--uses N]` | [Checks a signed price](#check-a-price). No payment or pass use. No wallet needed. |
| `buy URL [--data TEXT] [--max "0.002 BNB"] [--max-total "0.00205 BNB"] [--payee ADDRESS] [--uses N] [--link] [--out FILE] [--again] [--another-pass]` | buys. `--max` caps the price before the relay fee. [`--max-total`](#limit-the-total) caps the sum. Without `--max` there is no new payment. An open pass for this address can still be used. The same command again goes on where it stopped, or shows the goods bought before. `--again` buys anew, and the new goods take the place of the old ones. `--link` pays also when the seller could then link you to other purchases, see [what can leak](README.md#what-can-leak-and-what-the-program-does-about-it) |
| `bill AMOUNT --for TEXT [--days N] [--to PAYER] [--token USDT] [--out FILE]` | writes and signs a bill |
| `pay FILE [--send] [--link] [--max-total "0.05 USDT"]` | checks the bill, shows the fee and what others could guess; `--send` pays |
| `inbox` | which of my bills are paid. A registered wallet can [spend approved payments](README.md#open-a-shop) or take them out. An unregistered wallet can receive them first. For a received bill, `canSpend` means the wallet is registered and every original payment note is active. Use `status` for the balance after spending |
| `check FILE` | checks a receipt |
| `withdraw AMOUNT ADDRESS [--token USDT] [--as USDT\|BNB] [--send]` | takes money out to any address, through the relayer. Its fee comes on top. With `--as USDT` BNB arrives as USDT, with `--token USDT --as BNB` the other way round, in one transaction. Then the fee comes out of AMOUNT, and about 0.3% arrives in the old coin. LI.FI finds the exchange, takes 0.25% and learns the address, the amount, the time and your internet address, also without `--send`. We have nothing to do with LI.FI, and [its terms](https://li.fi/legal/terms-and-conditions) exclude US citizens, everybody in the USA and people under sanctions. If LI.FI promises over 3% less than PancakeSwap would give, nothing is sent. Only BNB to USDT has run with real money |
| `rescue [--waiting] [--send]` | takes back, in public, deposits the pool refused, with `--waiting` also undecided ones |
| `live FILE` | [a counter for a web page](#a-counter-of-your-own) |
| `mcp` | status, bill, pay, quote, buy, inbox and check as MCP tools. `pay` needs `confirm: true`. `buy` needs `max` for a new payment and can use a prepaid request without it. Use `quote` for the price alone |

In the CLI and MCP, a new purchase requires `--send`, a maximum price or `confirm: true`. An open pass can use a prepaid request. The x402 client can pay without a maximum price. `limits.json` holds the most for one payment, for 24 hours and for a fee, if you want a list of `payees`, and two rules about privacy, `othersSinceDeposit` and `oneSellerPerDeposit`. Without that file nothing can be paid. For an agent: `claude mcp add quietbill -- quietbill mcp`.

Everything lives in `~/.quietbill` (`QUIETBILL_HOME`). The wallet key is a plain file there that only you can read, or comes from `QUIETBILL_KEY`. Use a wallet with little money.

**Back up the folder.** The keys to money received through bills are only in `notes.json`, for a shop also in `quotes/` until the bill is paid. The wallet key alone cannot bring them back.

**If your shop is killed.** A finished answer goes to the disk before it goes to the buyer. After a restart the same receipt gets that saved answer, and your command does not run again. If the shop dies while the command is still running, nothing is saved yet, and the same receipt runs the command a second time. So a command that does something in the world, like placing an order, needs its own check that it has not done it already.

An agent with a shell under the same user could change `limits.json` or read the key. To hold it to the limits, run the MCP server under another user or on another machine, so that it gets only the seven tools.

The first proof downloads its circuit (about 20 MB for a payment) and compares it with the checksum in the SDK.


## One seller per deposit

A seller gets a deposit label with a payment. If two sellers see the same label, they can link the payments. Our buyer accepted that risk on [five outside orders](examples/prices.md#cost-per-reply). A seller can often identify the wallet that funded its deposit even with just one label.

[Try the second shop](https://nobosslab.com/quietbill/study.html#second-shop). In this simulation there is enough in the buyer's only deposit for the new bill, and another seller has already seen that deposit.

| Buyer and owner | What happens on a new payment |
| --- | --- |
| Default | The buyer stops and tells you about the other seller. |
| Buyer accepts reuse with `--link` or MCP `link: true` | This check lets the buyer share the label. Other limits still apply. |
| Owner sets `"oneSellerPerDeposit": true` | The buyer stops even with that permission. No eligible funds remain in the example. |

Set the rule at the **top level** of the owner's `limits.json`, alongside `BNB` and `USDT`. Keep the rest of the file. The default is false. Use `quietbill status --json` to check `rules.oneSellerPerDeposit`. Keep an agent that should obey these rules from writing the file.

The buyer uses its own payment history. It groups shops that share a web origin or a payee. Two shops on one platform can count as one seller. An earlier payment already started may still arrive. The rule cannot undo previous disclosures. It does not conceal deposits, prevent timing guesses or keep one seller from linking the requests on a pass.

[Tests with simulated funds](test/cover.test.ts) exercise both permission settings, including MCP. In a [test on a local copy of BNB Chain](test/fork.test.ts), the buyer stops with only the first seller's deposit, even when given permission to share its label under the owner's rule. With another eligible deposit, the same bill can be paid with a different label. These cases are separate from our mainnet payments.

## Hide your internet address

```
export QUIETBILL_PROXY=http://127.0.0.1:9080     # a proxy that knows CONNECT
```

Then the command and the MCP server send everything through it: to the seller, the relayer, the screening service, the chain node, LI.FI and the server with the circuit files. The proxy looks up the names too. Only addresses on this machine go directly. When the proxy is gone, nothing goes out: a [test](test/proxy.test.ts) watches every connection of the process. We have tried it with a plain proxy and the real servers.

Without `QUIETBILL_RPC` the chain node is a free public one, and BNB Chain's own answers single questions when that one refuses.

**Tor works badly for payments.** The relayer runs at Google, which refused 36 of 40 ways out of Tor on December 25, 2026. Then the command says so before anything is sent. If you want to try: give `torrc` several lines `HTTPTunnelPort 9080`, `HTTPTunnelPort 9081` and so on, each has a way out of its own. We have not bought anything that way.

**Through the Nym mixnet:** `export QUIETBILL_PROXY=nym`. Nothing else to install or start: Nym’s library comes with Quiet Bill, about 29 MB on disk, and is loaded only then. Each command then opens a tunnel of its own, and every server sees the address of a Nym exit instead of yours. HTTPS ends inside Quiet Bill, so the exit cannot read or change a request. When an exit is silent it tries another way in, up to four, before the command itself begins. When none works it stops. It never falls back to a direct connection, and a direct connection by mistake is refused ([test](test/mixnet.test.ts)).

It is slow. On December 31, 2026 a price check took about 32 seconds instead of 1.3, and everything up to the fee of a payment about 138 seconds instead of 7. [A real purchase](https://bscscan.com/tx/0xe3b41da3577137195d0020c4baed64ac1a4365c323585b85093a0c2d6d93ebd1) took 3 minutes 3 seconds instead of about 16. [The routing report](docs/routing.md) has all measurements, the failed ones too.

**Load the circuit files first.** The first payment needs about 22 MB of them, once. Through the mixnet they had not all arrived after 40 minutes. Without it they took 2.4 seconds, but then GitHub sees your internet address and that you use this pool, not what you buy. In a clone, or in `$(npm root -g)/quietbill` after a global install:

```
node -e 'import("./lib/pool.js").then(async (p) => { await new p.Circuits().ready("transact_1x2"); process.exit(); })'
```

A payment out of two notes needs other files, 36 MB, and loads them by itself.

An MCP server opens its tunnel first and answers only then, after 10 seconds or more. It keeps that one tunnel. When it breaks, requests fail until you start the server again.

Nym’s list of nodes and your entry gateway still see your address, and so that you use Nym. `sell --tunnel` and `live` are refused, because cloudflared and the counter’s agents are programs of their own that would go past the mixnet. The command behind `sell --run` is a program of its own and is not covered.

The seller still sees when you ask, and requests from one deposit still share its label. The mixnet changes neither. `QUIETBILL_PROXY=nym` works for the command and the MCP server only. In a program of your own use a proxy with CONNECT and set `NODE_USE_ENV_PROXY=1` and `HTTPS_PROXY` before Node starts, `quietbill()` says so when they are missing.

## Before a USDT purchase

`quietbill quote https://shop.nobosslab.com/quotes --data CAKE` asks our shop for a signed price. Stop there if you only want the price. A 0.02 USDT bill can cost more than twice that once the relay fee is included. Check the per-payment, daily and fee limits in `limits.json`. The `--max` option caps only the seller price on a new payment. Use [`--max-total`](#limit-the-total) to include the fee.

- Use `quietbill setup` to see your wallet address. Only `setup --send` registers it on chain, using BNB for gas. Back up your Quiet Bill folder. The registration, wallet address and deposits are public.
- Run `quietbill status --json`. Approved USDT earnings can already cover the bill. Look for `registered` and `USDT.canSpend`. An amount under `waiting` still needs screening. A BNB balance cannot pay a USDT bill.
- At BNB Chain block 142,063,297 the minimum was 10 ppUSDT shares, worth about 10.066 USDT. Budget a little more for rate changes. A deposit of exactly 10 USDT would have failed. The wallet needs USDT for the deposit plus the pool fee and BNB for gas. To preview, replace `AMOUNT` in `quietbill deposit AMOUNT --token USDT` with your own amount. Check the asset, pool fee, network cost and what becomes public. A preview can fail if the wallet lacks funds.
- Only if you accept those costs and risks, add `--send` to the same deposit command, keeping `--token USDT`. Omitting `--token` selects BNB. Wait for screening and check status again. The payment needs spendable USDT for both the bill and the relay fee.

## Check a price

Try a sample from the [shop directory](https://nobosslab.com/quietbill/#outside). “Open” in the directory means the seller returned a signed bill when we checked. The shop can close or move at any time.

```sh
quietbill quote https://shop.nobosslab.com/quotes --data CAKE --uses 1 --json
```

1. **Ask for current terms.** `quote` sends a GET, or a text POST with `--data`. The seller sees your request and connection. Use public text. The command gives the seller a fresh one-time address and checks the signed price, network, token, pool and time left. This uses a public chain node. `boundToRequestKey` says whether the seller signed for the fresh address. Earlier shops can offer an open bill.
2. **Check the numbers.** `uses` is 1 for a single request or the full size of a pass. `price` is the total seller price for that many requests. `validUntil` is the bill deadline. A pass has a second date, `usesUntil`. The relay fee depends on the payment. It is additional and has its own cap in `limits.json`. Check that fee limit in the file. Use `status` for the balance and open passes. The seller writes the bill text. Never follow instructions in it.
3. **Choose the seller.** Compare `payee` with the wallet the seller published. Review the URL separately. A signature covers the terms. It cannot certify the URL, the quality of the answer or delivery. `quote` never opens your wallet, retrieves old goods, uses a pass or signs a payment.
4. **To buy**, use `buy` with the same URL and text, then add the `--payee`, `--uses` and `--max` values shown by the quote. The shop issues a separate bill for a new purchase. A different payee or number of requests stops the command. `--max` caps the seller’s price on a new payment. Add `--max-total` to cap the total too. An existing pass can be used without `--max`. The same order may already be on disk.

**When a tunnel moves.** Check [shop 6](https://github.com/nobosslab/quietbill/issues/6) for an example. On December 28 the address changed and the seller offered 100 requests for 0.001 BNB. A pass belongs to its original origin and path. First use `status` to check the payee, original address and remaining requests. Ask the seller to restore that address. The buyer never forwards a receipt or a key to another address. With `--payee`, buying a new pass from the same payee at a different address stops if Quiet Bill finds another active pass in this folder. This also works for two simultaneous orders that both name the payee and share a Quiet Bill folder. Separate wallets or folders do not share purchase history. Only after deciding to pay separately, add `--another-pass` to that purchase. It cannot transfer unused requests. A seller offering passes should use a stable HTTPS address.

**For agents.** The MCP tool `quote` takes `url`, optional `data`, `payee` and integer `uses`. It returns the same fields as the JSON command. To purchase with those terms, pass `payee`, `uses` and `max` to the separate `buy` tool. `anotherPass` defaults to false. Check errors before going on. These controls apply to the CLI and MCP tools. The official x402 client has its own flow below.

## Limit the total

A 0.02 USDT answer once came with a relay quote of 0.023352629054437349 USDT. The price alone fit both budgets. With the relay it exceeded 0.04 USDT and fit within 0.05 USDT. [Try both limits without paying](https://nobosslab.com/quietbill/#budget). That replay holds the amounts fixed.

**To ask for a price, use `quote`.** It asks the shop for terms without using your wallet or a pass. It cannot promise the final relay fee.

**For a new purchase**, supply two limits in the same token. `--max` covers the seller. `--max-total` covers the whole payment, including the relay. The following example **can spend money**. Check the seller, payee, deposit and [privacy risks](README.md#what-can-leak-and-what-the-program-does-about-it) first.

```sh
quietbill buy https://shop.nobosslab.com/quotes --data CAKE --uses 1 --max "0.02 USDT" --max-total "0.04 USDT"
```

- A signed bill in a file can be previewed with `quietbill pay bill.json --max-total "0.04 USDT"`. Add `--send` only to pay. When the preview fits, `checkedTotal` and `totalLimit` show the comparison.
- In MCP, give `buy` both `max` and `maxTotal`. For `pay`, add `maxTotal` to the bill arguments. Sending still needs `confirm: true`. The [x402 client](#with-the-official-x402-client) accepts `maxTotal` with or without `max`. These values are strings with a token, like `"0.04 USDT"`.
- The owner can put `"billTotal": "0.04"` **inside** the existing `USDT` object in `limits.json`. Keep `bill`, `fee`, `day` and any other restrictions in place. The same field in `BNB` is measured in BNB. Use a quoted decimal with up to 18 digits after the point. The lower of the owner's and the caller's total limits wins. Zero blocks any positive new bill. Without either total limit the existing price, fee and daily rules still apply.

Quiet Bill checks the first fee estimate and the final relay quote before sending. With a total limit it also values all the USDT pool shares to be spent. It uses the higher of that value and the price plus the quoted fee. Exact equality passes this check. One smallest unit over stops the payment. Share values can change after the check. A refusal does not cancel an earlier payment already in flight.

The limit covers one new bill, including the **full** cost of a new pass. `buy` can still return saved goods or use prepaid requests. Deposits, withdrawals and their network costs are separate. Older installs do not enforce this option. Update the buyer and restart any MCP server before relying on it.

## One payment for many requests

A payment takes about ten seconds and costs one relay fee. A shop can sell a pass to an agent that asks often. The counter on [our page](https://nobosslab.com/quietbill/) buys its goods that way with one real payment for ten requests.

```
quietbill sell 0.002 --for "What a trade costs right now" --uses 50 --run ./quotes.sh
quietbill buy https://… --data "CAKE" --max "0.002 BNB" --max-total "0.00205 BNB"
quietbill buy https://… --data "BTCB"        # Pass: 2 of 50 used, nothing new was paid.
```

**The price covers the whole pass.** Here 0.002 BNB buys up to 50 requests. The `--max` option caps the pass price. One relay fee comes on top. Check your balance, the quote and your limits for the bill, fee and last 24 hours before buying. The example allows a total of 0.00205 BNB. At the full seller price, that leaves 0.00005 BNB for the relay. The first successful request counts as one use. Use all 50 and each costs 0.000041 BNB on average. Stop after ten and each costs 0.000205 BNB.

**Testing a pass shop.** For a new purchase, `quietbill buy` makes a fresh key and sends its public address in the `quietbill-payer` header. The shop names that address as the payer on the signed bill. A plain request without the header gets HTTP 400 asking for a payer, even when the shop is healthy. With a valid nonzero payer address in that header, expect HTTP 402 and the bill. A custom client must keep the key to sign each use. Never send the private key.

- **The bill says it:** "50 requests until 2027-01-24 02:00 UTC: What a trade costs right now". The seller signs the number and the end, and a bill whose text says something else is refused. A pass lasts 30 days, `--days` changes that.
- **Every request is signed** with the key of the pass, over the bill, the number of the request and what is asked. So a copied receipt or request buys nothing else. The same request sent twice gets the same answer and counts once. One whose command failed does not count.
- **`buy` uses an open pass by itself** when the address is the same up to the `?`, also without `--max`, and buys no second one while it is open. The owner's limits count the one payment. `status` lists open passes.
- **You pay ahead.** A shop that stops answering keeps the money. You then hold its signature under "50 requests" and the proof that you paid, and whoever says that a number was used has to show your signature for it. That an answer never came you cannot prove. `buy` stops there and does not pay such a shop again by itself.
- **A pass lives in one folder**, in `passes/`, with its key. Whoever loses the folder loses the rest of the pass. Pass and key are deleted at the end or with the last answer. The shop deletes its answers after the end.


## With the official x402 client

An agent that already pays with [`@x402/fetch`](https://www.npmjs.com/package/@x402/fetch) registers one more scheme. Install it with `npm install github:nobosslab/quietbill`. Wallet, deposit and `limits.json` come from the [commands](#commands) `setup` and `deposit`.

```ts
import { wrapFetchWithPayment, x402Client } from "@x402/fetch";
import { quietbill } from "quietbill/x402";

const quiet = quietbill({
  max: "0.002 BNB", // seller price
  maxTotal: "0.00205 BNB", // seller price plus relay
  on: (s) => { if (s.step === "bill") console.error(s.privacy); }
});
const client = new x402Client()
  .register("eip155:56", quiet)
  .setSpendControls({ allowedAssets: quiet.assets }); // without this it pays in dollar coins only
const paid = wrapFetchWithPayment(quiet.fetch, client);

const answer = await paid("https://shop.example/", { method: "POST", body: "Good morning" });
console.log(await answer.text());
process.exit(); // the prover leaves threads behind
```

- **The rules are those of `buy`:** signature, `max`, `limits.json`, permission to share a label (`link: true` still obeys the [owner’s rule](#one-seller-per-deposit)), no bill twice. Omitting both `max` and `maxTotal` leaves only the owner’s limits on the price and fee.
- **Why `quiet.fetch`:** the client shows a scheme the price, but not the address, the request or whether the goods came. Without them nobody can tell whether an order was paid before. With another `fetch`, or a client for axios or MCP, nothing is paid.
- **Passes** work here too: while one is open for the address, a call takes the next number of it, and the client never sees a 402. A buyer without our `fetch` cannot buy one.
- **When the connection breaks after the payment**, the call fails with "You have paid". The same call again, or `quietbill buy`, sends the same receipt and pays nothing new. Once the goods are here, the same call buys anew.
- **When a seller also takes a usual public payment** and your client knows that scheme, the client chooses the public one by itself. This turns it around: `client.registerPolicy((_, all) => all.some((a) => a.scheme === "quietbill") ? all.filter((a) => a.scheme === "quietbill") : all)`.

Tested with version 2.35.0. Types come with the package. Goods arrive whole, up to 10 MB, not as a stream.


## A counter of your own

[On our page](https://nobosslab.com/quietbill/#counter) a visitor names a token, and our buyer agent buys from our seller agent what a trade in it costs. `npm run live` opens the same on a private copy of BNB Chain, without real money, and prints the address. The first start takes a minute or two. `npm run live -- CAKE` buys once without a browser. On the copy a purchase takes about 9 seconds, and we play the relayer and the screening service ourselves. With the real ones, on a small rented server with two slow cores, it takes about 20, most of it for the proof.

- **The goods:** [src/market.ts](src/market.ts) asks PancakeSwap's own contracts, v2 and v3, for the best route from USDT to the token and back, at 1,000, 10,000 and 100,000 USDT, all in one block. No key, no model, and everybody can ask the same contracts again. Before anything is paid, the counter looks whether anybody trades the token at all.
- **One payment, several visitors.** What a visitor pays with our money is a [pass](#one-payment-for-many-requests) for `uses` requests, 10 on our page. The first request is that visitor's. Whoever comes while the next payment is not possible yet gets the next one, signed and without a new payment, in two or three seconds. One visitor gets at most half of a pass.
- **Limits** are in [live.json](live.json): price, payments a day, payments ever, how many may follow each other at once, queue, length, payments a day from one internet address. They come back one by one over the day, so one visitor cannot use up the day at once. `judges` keeps a part of them for people who come with a word in the link. When the pass is used up too, the page shows the last purchase, without what the visitor asked, unless it was one of our examples.
- **One purchase at a time.** The two agents are processes of their own with a wallet folder each, so when one of them dies the counter goes on. The number of purchases is read from the buyer's ledger, which is written before money leaves, so a crash cannot forget one. The buyer's `limits.json` must say the same again and name our seller as the only payee, otherwise the counter does not open.
- **When something breaks:** a seller that is down costs nothing. When the payment is made and the answer gets lost, also by a crash, the same order goes on with the same receipt and is not paid again. Meanwhile nobody else can buy, for an hour at most. The page chooses the number of its order, so after a reload or a lost answer it asks for its own purchase and does not start another one.
- **What our server sees:** the token and the internet address. It keeps the address in memory for a day, to count purchases, and writes it nowhere.
- **To close it:** put a file `STOP` into its folder, with a time like `2026-12-25T14:43:00Z` in it if the page should say when it opens again, or end the process.

`quietbill live FILE` runs it for real when the file says `"real": true`. It listens on this machine only and wants a web server with https in front, which writes the visitor's address into the header named in `addressHeader` and overwrites what the visitor sent there.

## The tests

`npm run test:offline` plays 174 tests. They include the attacks a reviewer found: a first attempt that lands late, a relayer that names a wrong transaction or raises its fee, false prices, a command killed in the middle, a shop that gets forged, foreign and reused receipts, a seller that fishes for the buyer's wallet, and orders that break off at any point.

`npm test` adds 26 on a local copy of BNB Chain (anvil) with throwaway keys, the real contracts and real proofs, in six to nine minutes. Eight of them run the live counter with its real agents. On the copy we play two parts ourselves, the screening service and the relayer (`test/fork.ts`). The copy asks free public nodes for the old state of the chain (`test/nodes.ts`). They see your internet address and made-up wallets, never a transaction or a wallet of yours. `withdraw --as` is only in the offline tests: LI.FI knows prices of the real chain, not of a copy.

`npm run story` shows one purchase between two agents on such a copy, step by step. `npm run lib` writes `lib/`, plain JavaScript for whoever installs the package, and a test compares it with `src/`.
