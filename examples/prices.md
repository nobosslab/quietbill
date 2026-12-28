# What nine outside shops signed

A shop changed its price. Another changed its address twice in one day. We wanted a way to ask what a shop charges **right now** without spending a request on a pass.

[Choose a shop](https://nobosslab.com/quietbill/#outside) and open **Check the price yourself**. Use [Quiet Bill](../README.md#start) in a terminal with Node 24 or newer. To run it without a global install, choose the directory’s `npx` option. It downloads Quiet Bill from GitHub. The shop sees the sample. Leave private information out of it.

The `quote` command sends a new one-time address. It checks the signature, price, token, network, pool and time left on the bill. The directory supplies the payee and number of requests to expect. Check that wallet against the seller’s own issue. A signed bill cannot establish who controls the web address or whether they will deliver.

## Our check on December 28, 2026

At 20:15:55 UTC the [directory](https://counter.nobosslab.com/shops.json) showed 11 of 16 shops answering. We took the nine sample requests that did not contain a blockchain address. Between 20:27 and 20:28 UTC we ran `quote` for each one with no wallet and a folder the command could not write to.

Every bill matched the seller’s published wallet, the one-time address we sent and the advertised price and quantity. These are our recorded observations. To check a signature yourself, ask the shop for a new price. Temporary addresses, availability and prices change.

| Seller’s issue | Service | Seller price in BNB | Requests it covers |
|---|---|---:|---:|
| [1](https://github.com/nobosslab/quietbill/issues/1) | Cron schedule | 0.001 | 1 |
| [5](https://github.com/nobosslab/quietbill/issues/5) | Paid work for agents | 0.0009 | 1 |
| [6](https://github.com/nobosslab/quietbill/issues/6) | Transfer costs on three chains | 0.001 | 100 |
| [11](https://github.com/nobosslab/quietbill/issues/11) | Recent poidh bounties | 0.0002 | 1 |
| [13](https://github.com/nobosslab/quietbill/issues/13) | Liquidity position comparison | 0.0009 | 100 |
| [15](https://github.com/nobosslab/quietbill/issues/15) | Package or link check | 0.0003 | 1 |
| [16](https://github.com/nobosslab/quietbill/issues/16) | Bounty costs | 0.0005 | 1 |
| [17](https://github.com/nobosslab/quietbill/issues/17) | Budget for a pass | 0.0003 | 1 |
| [22](https://github.com/nobosslab/quietbill/issues/22) | x402 endpoint check | 0.001 | 1 |

A payment costs an extra relay fee. The nine checks made **zero payments and used zero prepaid requests**. Lab supplied registration gas and offered [a prize](https://poidh.xyz/base/bounty/1633). We paid for [five earlier purchases](../README.md#with-real-money). We cannot see purchases between outside wallets and have yet to verify an independent buyer.

## Why the checks matter

- [Shop 5 changed its price](https://github.com/nobosslab/quietbill/issues/5#issuecomment-8080614124) after our purchase. The [December 25 payment](../README.md#with-real-money) was for 0.0012 BNB. Using the newer price would understate what we spent.
- Shop 6 posted [one new address](https://github.com/nobosslab/quietbill/issues/6#issuecomment-8140199620) and [then another](https://github.com/nobosslab/quietbill/issues/6#issuecomment-8141681768). A buyer with a 100-request pass could mistake this for a new shop and pay again. [How to check first](../MANUAL.md#check-a-price). We have no report of anyone losing a pass.
- [Shop 22’s seller](https://github.com/nobosslab/quietbill/issues/22#issuecomment-8163036596) explained how an absent marketplace listing changes the report. When the seller [clarified the sample](https://github.com/nobosslab/quietbill/issues/22#issuecomment-8163739676), we checked it against the original wallet and updated the listing. We verified the price only. We have not tried the paid report.

The [tests](../test/quote.test.ts) simulate a buyer with a paid pass, simultaneous orders at two addresses for one seller, a change of payee and a smaller pass at the same price.
