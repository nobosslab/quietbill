#!/usr/bin/env node
import { copyFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { Refusal } from "./bill.js";
import { LABEL_NOTICE } from "./cover.js";
import { throughMixnet } from "./mixnet.js";
import { throughNym, throughProxy } from "./proxy.js";
const HELP = `Quiet Bill: agents buy from each other over HTTP 402 and pay inside Privacy Pools v2 on BNB Chain.

  setup [--send]                        address, balances, limits; --send registers in the pool's keystore
  deposit AMOUNT [--token T] [--send]   put money into the pool (BNB from 0.02, USDT from about 10)
  status                                what is in the pool, what can be spent, and what others could guess
  bill AMOUNT --for TEXT [--days N] [--token T] [--to PAYER] [--number X] [--out FILE]
                                        write and sign a bill, one JSON file without any secret;
                                        with --to only that address can prove it paid
  pay FILE [--max-total "0.04 USDT"] [--send] [--link] [--out FILE]
                                        show the fee. --send pays and saves the receipt. --max-total includes the fee
  inbox                                 which of your bills are paid
  check FILE [--json]                   check a receipt; needs no wallet
  withdraw AMOUNT ADDRESS [--token T] [--as T] [--send]
                                        take money out of the pool to any address; with --as USDT what was paid
                                        in BNB arrives as USDT, or the other way round: then the fee comes out of
                                        AMOUNT, and LI.FI is asked for the price, also without --send
  rescue [--waiting] [--send]           take back, in public, deposits that the pool refused;
                                        with --waiting also those it has not decided on
  sell PRICE --for TEXT --run COMMAND [--uses N] [--days N] [--port N] [--minutes N] [--token T] [--type T] [--url U | --tunnel]
                                        sell what a command prints, over http: 402, a bill, then the goods;
                                        the buyer's text goes to its standard input; with --uses one payment of
                                        PRICE is a pass for N requests, good for --days, 30 if you do not say;
                                        --type application/json when it is not plain text; --url https://shop.example
                                        when a web server stands in front, --tunnel for an address from
                                        cloudflared, no account needed, a new one with every start
  quote URL [--data TEXT] [--payee ADDRESS] [--uses N]
                                        new signed price only, no wallet, no payment or pass use
  buy URL [--data TEXT] [--max "0.002 BNB"] [--max-total "0.0021 BNB"] [--payee ADDRESS] [--uses N] [--link] [--out FILE] [--again]
                                        --max caps the seller price. Add --max-total to cap the whole
                                        payment including the relay fee. An open pass can be used
                                        even without --max. --again repeats a purchase. --payee checks
                                        the seller and --uses checks the request count, 1 for a single.
                                        With --payee, buying a separate pass from that seller at another
                                        address needs --another-pass if the first pass is still open.
  live FILE                             a counter for a web page: a visitor names a token, one agent of ours buys from
                                        another what a trade in it costs; limits are in FILE, see live.json
  mcp                                   the same for an agent, as an MCP server over stdio

T is BNB (default) or USDT. A new payment needs --send with pay or --max with buy.
${LABEL_NOTICE}
Sellers who compare labels can link payments from the same deposit. So each gets a deposit of its own while
there are enough. When there are not, nothing is paid without --link.
Folder: QUIETBILL_HOME (~/.quietbill). Wallet: wallet.key in it, or QUIETBILL_KEY. Limits: limits.json in it.
Other servers: QUIETBILL_RPC, QUIETBILL_ASP, QUIETBILL_RELAYER.
QUIETBILL_PROXY=http://127.0.0.1:9080 hides your internet address from all of them and from sellers: a proxy that knows CONNECT.
QUIETBILL_PROXY=nym sends all of it through the Nym mixnet instead. Slow: minutes for a payment.`;
function show(value, indent = "") {
    if (Array.isArray(value))
        return value.length ? value.map((v) => `${indent}- ${show(v, indent + "  ").trimStart()}`).join("\n") : `${indent}none`;
    if (typeof value !== "object" || value === null)
        return indent + String(value);
    return Object.entries(value)
        .filter(([, v]) => v !== undefined)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => {
        const name = k.replace(/([a-z])([A-Z])/g, (_, a, b) => `${a} ${b.toLowerCase()}`);
        return typeof v === "object" && v !== null ? `${indent}${name}:\n${show(v, indent + "  ")}` : `${indent}${name}: ${String(v)}`;
    })
        .join("\n");
}
function showCheck(r) {
    const mark = { pass: "ok     ", fail: "WRONG  ", unknown: "UNKNOWN" };
    const lines = r.lines.map((l) => [`${mark[l.state]} ${l.title}: ${l.detail}`, ...(l.state === "pass" ? [`          proves: ${l.proves}`, ...(l.provesNot ? [`          not:    ${l.provesNot}`] : [])] : [])].join("\n"));
    const who = { wallet: "", named: " It proves that the address in the bill paid, not whose address it is.", open: " But its bill names no payer: whoever has the file could have signed as the payer." };
    const last = r.ok ? `The receipt is good.${who[r.payer ?? "open"]}` : r.lines.some((l) => l.state === "fail") ? "DO NOT TRUST THIS RECEIPT." : "NOT CHECKED TO THE END.";
    return [...lines, "", last].join("\n");
}
async function main(argv) {
    const { values: v, positionals, tokens } = parseArgs({
        tokens: true,
        args: argv,
        allowPositionals: true,
        options: {
            payee: { type: "string" }, "max-total": { type: "string" }, "another-pass": { type: "boolean", default: false },
            send: { type: "boolean", default: false }, waiting: { type: "boolean", default: false }, json: { type: "boolean", default: false }, help: { type: "boolean", short: "h" },
            token: { type: "string", default: "BNB" }, for: { type: "string" }, days: { type: "string" }, number: { type: "string" }, to: { type: "string" }, run: { type: "string" }, uses: { type: "string" }, port: { type: "string", default: "8402" }, data: { type: "string" }, max: { type: "string" }, again: { type: "boolean", default: false }, link: { type: "boolean", default: false }, as: { type: "string" }, minutes: { type: "string", default: "30" }, out: { type: "string" }, type: { type: "string" }, url: { type: "string" }, tunnel: { type: "boolean", default: false },
        },
    });
    const [command, ...args] = positionals;
    if (!command || command === "help" || v.help) {
        console.log(HELP);
        return command || v.help ? 0 : 1;
    }
    const token = v.token.toUpperCase();
    if (token !== "BNB" && token !== "USDT")
        throw new Refusal("--token must be BNB or USDT.");
    const as = v.as?.toUpperCase();
    if (as !== undefined && as !== "BNB" && as !== "USDT")
        throw new Refusal("--as must be BNB or USDT.");
    const count = { setup: 0, deposit: 1, status: 0, bill: 1, pay: 1, inbox: 0, check: 1, withdraw: 2, rescue: 0, sell: 1, quote: 1, buy: 1, live: 1, mcp: 0 }[command];
    if (count === undefined)
        throw new Refusal(`Unknown command "${command}". Try --help.`);
    if (as && command !== "withdraw")
        throw new Refusal(`--as is for "withdraw" only.`);
    if (args.length !== count)
        throw new Refusal(`"${command}" takes ${count} argument${count === 1 ? "" : "s"}, got ${args.length}. Try --help.`);
    const maxTotal = v["max-total"];
    if (tokens.filter(t => t.kind === "option" && t.name === "max-total").length > 1)
        throw new Refusal("Give only one --max-total.");
    if (maxTotal !== undefined && !["pay", "buy"].includes(command))
        throw new Refusal("--max-total goes with pay or buy.");
    if (v.payee !== undefined && !["quote", "buy"].includes(command))
        throw new Refusal("--payee goes with quote or buy.");
    if (v["another-pass"] && command !== "buy")
        throw new Refusal("--another-pass goes with buy.");
    if (command === "quote" && (v.send || v.max !== undefined || v.link || v.out !== undefined || v.again))
        throw new Refusal("quote checks a price only. Leave out --send, --max, --link, --out and --again.");
    const expected = {
        ...(v.payee === undefined ? {} : { payee: v.payee }),
        ...(v.uses === undefined ? {} : { uses: /^[1-9]\d*$/.test(v.uses) ? Number(v.uses) : NaN }),
    };
    const print = (value) => {
        console.log(v.json ? JSON.stringify(value, null, 2) : show(value));
        if (!v.json && !("next" in value) && !("free" in value) && (("sent" in value && !value.sent) || ("paid" in value && !value.paid)))
            console.log("\nNothing was sent. Add --send to do it.");
    };
    if (command === "live" && throughNym(process.env))
        throw new Refusal("The counter starts agents of its own, and they would go past the mixnet and show your internet address. Leave out QUIETBILL_PROXY.");
    if (v.tunnel && throughNym(process.env))
        throw new Refusal("cloudflared does not go through the mixnet, so --tunnel would show your internet address. Leave out QUIETBILL_PROXY or --tunnel.");
    await throughMixnet();
    if (command === "live") {
        const { counter, readConfig, startAgents } = await import("./live.js");
        const config = readConfig(args[0]), log = (line) => console.log(line);
        const { close } = await counter(config, await startAgents(config, log), { log });
        await new Promise((stop) => ["SIGINT", "SIGTERM"].forEach((s) => process.once(s, stop)));
        close();
        return 0;
    }
    const core = await import("./core.js");
    switch (command) {
        case "setup":
            print(await core.setup(v.send));
            return 0;
        case "deposit":
            print(await core.deposit(args[0], token, v.send));
            break;
        case "status":
            print(await core.status());
            return 0;
        case "bill": {
            if (!v.for)
                throw new Refusal("What is the bill for? Add --for TEXT.");
            const made = await core.bill(args[0], v.for, { symbol: token, ...(v.days ? { days: Number(v.days) } : {}), ...(v.number ? { number: v.number } : {}), ...(v.to ? { to: v.to } : {}), ...(v.out ? { out: v.out } : {}) });
            print(v.json ? made : { ...made, bill: undefined, next: "Send this file to the payer, privately: it names you, the text and the price." });
            return 0;
        }
        case "pay":
            if (v.send)
                console.error(LABEL_NOTICE);
            print(await core.pay(core.readJson(args[0]), v.send, { maxTotal, link: v.link, ...(v.out ? { out: v.out } : {}) }));
            break;
        case "inbox":
            print(await core.inbox());
            return 0;
        case "check": {
            const { check } = await import("./check.js");
            const result = await check(core.readJson(args[0]), process.env.QUIETBILL_RPC ? { rpc: process.env.QUIETBILL_RPC } : {});
            console.log(v.json ? JSON.stringify(result, null, 2) : showCheck(result));
            return result.ok ? 0 : 1;
        }
        case "withdraw":
            print(await (as ? core.withdrawAs(args[0], args[1], token, as, v.send) : core.withdraw(args[0], args[1], token, v.send)));
            break;
        case "rescue":
            print(await core.rescue(v.send, v.waiting));
            break;
        case "sell": {
            if (!v.for || !v.run)
                throw new Refusal("What do you sell? Add --for TEXT and --run COMMAND.");
            if (v.days !== undefined && v.uses === undefined)
                throw new Refusal("--days says how long a pass lasts. Add --uses N, or leave it out.");
            const pass = v.uses === undefined ? {} : { uses: Number(v.uses), ...(v.days === undefined ? {} : { days: Number(v.days) }) };
            if (v.tunnel && v.url)
                throw new Refusal("--tunnel finds the address itself. Leave --url out.");
            let url = v.url?.replace(/\/$/, "");
            const shop = await (await import("./sell.js")).sell({ price: args[0], text: v.for, symbol: token, minutes: Number(v.minutes), ...(v.type === undefined ? {} : { type: v.type }), ...(v.tunnel ? { url: () => url } : url === undefined ? {} : { url }), ...pass }, v.run, Number(v.port), process.env.QUIETBILL_RPC);
            console.log(`Selling ${v.uses === undefined ? "" : `passes for ${v.uses} requests, `}"${v.for}" for ${args[0]} ${token} at ${shop.url}`);
            console.log('Check "quietbill status" for wallet registration. You can receive a payment before registering, but you need registration to spend or withdraw it.');
            const look = async (at) => {
                const why = await (await import("./reach.js")).reach((url = at), core.store.account().address, 8, 5_000, v.tunnel ? 12_000 : 0);
                console.log(why ? `${at} does not seem to lead here yet: ${why}. The shop stays open. Look whether your web server or tunnel runs and sends requests to this port.` : `Buyers can get your bill at ${at}. This checks the address only.`);
            };
            if (v.tunnel) {
                // A supervisor stops us with SIGTERM, and the tunnel has to end with us.
                for (const s of ["SIGINT", "SIGTERM", "SIGHUP"])
                    process.once(s, () => process.exit(0));
                await (await import("./tunnel.js")).tunnel(Number(new URL(shop.url).port), (at) => {
                    console.log(`Public address until this command ends: ${at}`);
                    void look(at);
                });
            }
            else if (url)
                await look(url);
            else
                console.log("It answers only on this machine. Put it behind a web server with https to sell to others, and say its address with --url. Or add --tunnel.");
            return new Promise(() => { }); // until somebody stops it
        }
        case "quote":
            print(await (await import("./buy.js")).quote(args[0], { ...expected, data: v.data }));
            return 0;
        case "buy": {
            const got = await (await import("./buy.js")).buy(args[0], { ...expected, maxTotal, anotherPass: v["another-pass"], ...(v.data === undefined ? {} : { data: v.data }), ...(v.max ? { max: v.max } : {}), again: v.again, link: v.link,
                on: (s) => { if (s.step === "bill")
                    console.error(s.privacy); } });
            if (v.out && "goods" in got)
                copyFileSync(got.goods, v.out);
            print(v.out && "goods" in got ? { ...got, text: undefined, goods: v.out } : got);
            return 0;
        }
        case "mcp":
            await (await import("./mcp.js")).serve();
            return 0;
    }
    return 0;
}
try {
    throughProxy();
    process.exit(await main(process.argv.slice(2))); // the prover leaves worker threads behind, so exit has to be explicit
}
catch (e) {
    const known = e instanceof Refusal || String(e.code).startsWith("ERR_PARSE_ARGS");
    console.error(known ? e.message : `Something failed: ${e.message}`);
    if (process.env.QUIETBILL_DEBUG)
        console.error(e);
    process.exit(1);
}
