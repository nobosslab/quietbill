# Routing report: Quiet Bill over the Nym mixnet

December 31, 2026, 13:51 to 15:07 UTC, macOS, Node 26. With `QUIETBILL_PROXY=nym` everything the command `quietbill` and its MCP server ask for goes through [Nym’s mixnet](https://nym.com) with [`@nymproject/mix-fetch`](https://www.npmjs.com/package/@nymproject/mix-fetch) 3.1.2.

**It works, and it is slow.** [One real purchase](#a-real-purchase) on BNB Chain, from the price to the goods, took 3 minutes 3 seconds. Without the mixnet it is about 16 seconds. A price check takes about half a minute instead of 1.3 seconds.

Raw data: [routing.json](routing.json), every run of the script below, also the failed ones. To run it again:

```sh
npm install
node examples/routing.ts 3            # address, price and receipt check, both ways. Free, no wallet
node examples/routing.ts exits 12     # one question to every server through 12 tunnels. Free, no wallet
QUIETBILL_HOME=… node examples/routing.ts one mixnet status     # one command. "buy" and "pay --send" can spend money
node examples/routing.ts table        # the numbers below, from routing.json
```

New runs are added to the file. Your own address is not written down.

## 1. Outbound flows

| To | Way | What for |
|---|---|---|
| The seller, here `shop.nobosslab.com` | **mixnet** | Price, receipt, goods |
| `relayer-v2-prod-149184580131.us-east1.run.app` | **mixnet** | The pool’s relayer: its details, the fee, the payment |
| `api-v2.0xbow.io` | **mixnet** | The pool’s screening service: lists of notes, deposits and approvals |
| `bsc-rpc.publicnode.com`, `bsc-dataseed.bnbchain.org`, or your `QUIETBILL_RPC` | **mixnet** | BNB Chain |
| `raw.githubusercontent.com`, `media.githubusercontent.com` | **mixnet** | Circuit files, before the first payment of each kind. Too slow in practice, see [below](#4-latency) |
| LI.FI | **mixnet**, not measured | Only for `withdraw --as` |
| Name lookups for all of these | **mixnet** | Nym’s library asks public name servers through the tunnel |
| `validator.nymtech.net` | clearnet | Nym’s list of nodes. No tunnel can exist before it is read, and the library reads it again from time to time. Learns your address and that you use Nym |
| One Nym entry gateway, another one for each command, port 9001 | clearnet | The first hop of the mixnet itself. Learns your address and that you use Nym, not where a request goes |
| Your own name server | clearnet | Is asked for the two names above |
| `127.0.0.1` | stays on the machine | A shop or a node of your own |

Not covered: the command behind `sell --run`, which is a program of its own, and links you open in a browser. `sell --tunnel` starts cloudflared and `live` starts the counter’s two agents. Those are other processes that would go past the mixnet, so both are refused together with `QUIETBILL_PROXY=nym`.

HTTPS ends inside Quiet Bill, not at the exit. Through the tunnel we asked four servers with false certificates (expired, self-signed, unknown issuer, wrong name). All four were refused. We did this by hand, it is not in the data file.

## 2. The address a server sees

`api.ipify.org` was asked in both ways.

| Time (UTC) | Without | With | Whose address, by Nym’s list |
|---|---|---|---|
| 14:00 | our own | `128.127.180.245` | node 3203, uzo17.turquoiselab.io, exit |
| 14:03 | our own | `152.53.80.130` | node 2692, gw-us-01.nym.aethergate.org, exit |
| 14:04 | our own | `185.246.188.214` | node 3125, nym-exit.nl-14.silentriver.foo, exit |
| 14:06 | our own | `185.100.84.199` | node 3262, nym-exit.ro-18.lunardao.net, exit |

Each command takes an exit by chance. The 26 tunnels that we asked for their address had 25 different ones.

**Do the servers accept Nym’s exits?** We opened 12 tunnels at 13:51 and 12 more at 14:28 and asked the shop, both nodes, the relayer, the screening service and GitHub through each. In 22 of the 24 all of them answered. In the other 2 the exit was silent for everything. The relayer, whose host had refused 36 of 40 Tor exits, refused none of the 22.

## 3. What stops a request from going past the mixnet

1. **There is no way back.** `fetch`, which Quiet Bill and its libraries use for every request, is replaced before anything is asked for. When the mixnet does not open or breaks, the request fails. The command never tries the direct line.
2. **A guard on every connection.** Any other TCP connection of the process is refused before it starts, whatever library makes it, except to Nym’s list and the entry gateway that was chosen at the start ([src/mixnet.ts](../src/mixnet.ts)).
3. **A test without a network**, [test/mixnet.test.ts](../test/mixnet.test.ts), about two seconds. It tries eight ways past the mixnet (`net`, `tls`, a bare socket, `http`, `https`, `http2`, the original `fetch`, `WebSocket`) and expects a refusal each time. It also checks that nothing goes out when the mixnet does not open. We removed the guard, and then the detour through the mixnet for one shop: the test failed both times.
4. **Two witnesses in the real runs.** Inside the process we write down each socket and name lookup. From outside, `lsof` lists the connections of the process every 0.3 seconds. In 31 runs over the mixnet, the purchase among them, both saw only `validator.nymtech.net:443` and entry gateways on port 9001. In the 18 runs without it, both saw the shop, the nodes, the relayer and the screening service directly, so they do notice.

`lsof` can miss a connection that lives for less than 0.3 seconds. The guard covers TCP in the main thread. It is there against mistakes, not against hostile code in a library.

## 4. Latency

Seconds, median, in brackets the fastest and the slowest. With the mixnet the time includes opening the tunnel. Some runs shared the line with other tunnels of ours.

| Command | Servers | Without | With |
|---|---|---|---|
| `quote`, a signed price | shop, node | 1.3 (1.2 to 2.0), 4 runs | 31.8 (16.6 to 62.1), 4 runs |
| `check`, a receipt | both nodes | 1.3 (1.2 to 1.4), 4 runs | 26.9 (14.1 to 32.7), 4 runs |
| `status` | screening service, node | 5.9 (5.5 to 6.0), 3 runs | 108.3 (102.6 to 110.3), 3 runs |
| `pay` without `--send`: a payment up to its fee | screening service, node, relayer | 6.7 (5.8 to 7.8), 3 runs | 137.7 (136.1 to 139.2), 2 runs |
| `buy`: price, payment, receipt and goods | all of them | 16, one run on December 26 | 182.6, one run |

| One request to | Without | With |
|---|---|---|
| the shop | 0.3 (0.2 to 0.4) | 6.5 (4.7 to 16.0) |
| the relayer | 0.2 (0.1 to 0.2) | 5.0 (0.5 to 9.2) |
| `bsc-rpc.publicnode.com` | under 0.1 (0.0 to 0.2) | 1.2 (0.3 to 13.8) |
| `bsc-dataseed.bnbchain.org` | 0.3 (0.2 to 0.3) | 5.0 (0.7 to 11.6) |

The first request to a server takes longest, later ones use the same connection. Most of the time goes into the pool’s list, 1.3 MB, 45 to 79 seconds. Quiet Bill reads it three times in one command and with the mixnet loads it once.

**Circuit files are the weak spot.** The first payment needs about 22 MB of them, once. Through the mixnet the first 3.2 MB took 6.5 minutes. The other 18.8 MB had not arrived after 40 minutes, then we stopped. Through another exit one megabyte took 153 seconds. Without the mixnet all of it took 2.4 seconds. So [load them first](../MANUAL.md#hide-your-internet-address), once and without the mixnet. That is one more clearnet exception, and your choice: GitHub learns your address and that you use this pool, not what you buy.

**Failures.** Of 44 tunnels in the data file 3 had a silent exit. The command notices that within 30 seconds and tries another way in, up to four, before the command itself begins. In the survey of exits it does not try again, so there it counts as a failure.

### A real purchase

At 15:04 UTC our test wallet bought a report on how crowded the pool is, for 0.00004 BNB, from a second shop of ours. Everything went over the mixnet through one tunnel: the bill, the lists, the proof’s way to the relayer, the receipt and the goods. It took 3 minutes 3 seconds and [paid on BNB Chain](https://bscscan.com/tx/0xe3b41da3577137195d0020c4baed64ac1a4365c323585b85093a0c2d6d93ebd1). The relayer took 0.00005445 BNB. Both agents are ours. For this one purchase the shop ran on the same computer behind a quick tunnel of cloudflared, so the mixnet covered the buyer only.

The closest comparison without the mixnet: on December 26 the same wallet bought the same report at `shop.nobosslab.com` for 0.00005 BNB in [16 seconds](https://bscscan.com/tx/0xf9f1bca15365db161108b2ab73b37f723e1dad082b5c6ee0ffc75b3b6fdc3bd7).

**An earlier attempt failed.** At 14:08 one note of the wallet no longer covered the price and the relayer’s higher fee. The program prepared to use two notes, and that needs another pair of circuit files, 36 MB. Our limit of 180 seconds for one request was too short for them, and we stopped the command after 472 seconds. It had not paid anything. The limit for these files is now an hour, and the manual says how to load them first. A review then found that a bill could expire while such files load and still be paid. Now its time is checked again just before the payment ([test](../test/attacks.test.ts)).

## What Nym does not hide

- **Deposits.** Address, amount and time are public on BNB Chain.
- **The deposit label.** The seller gets it with every payment and can often find the wallet that funded the deposit.
- **Timing.** The seller sees when you ask, the chain shows when a payment lands. With few payments in the pool that says a lot.
- **That one buyer asks them all.** During one command the seller, the relayer, the screening service and the node see the same exit address at the same time. The node is also asked about your wallet. Servers that compare notes can connect that.
- **What the exit sees.** It knows which servers are asked and when, not by whom and not what.
- **That you use Nym.** Your internet provider, Nym’s list and the entry gateway see it.
