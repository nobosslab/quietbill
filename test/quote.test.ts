// The directory's sample has to be safe even in a wallet that owns a pass from this shop.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { core, home, makeBill, me, payee, w } from "./fake.ts";
import { network, open, payments, seller, serve } from "./shops.ts";
const { quote, buy } = await import("../src/buy.ts");
const { PAYER, PAYMENT } = await import("../src/x402.ts");
const max = "0.002 BNB";

function buyerFiles() {
  const snapshot = new Map<string,string>();
  function capture(f: string) {
    const bytes = readFileSync(join(home, f));
    snapshot.set(f, bytes.length ? createHash("sha256").update(bytes).digest("hex") : "");
  }
  for (const dir of ["orders","passes","receipts"])
    if (existsSync(join(home, dir))) for (const f of readdirSync(join(home,dir))) capture(dir+"/"+f);
  for (const f of ["wallet.key","payments.json","limits.json"]) if (existsSync(join(home,f))) capture(f);
  return snapshot;
}
// Even a refused buy takes the order lock. Only an empty SQLite lock may have appeared.
function unchangedAfterRefusal(before: Map<string,string>) {
  const after = buyerFiles();
  for (const [file, contents] of after)
    if (!before.has(file) && /^(orders|passes)\/(?:seller-)?[0-9a-f]{32}\.lock$/.test(file) && !contents) after.delete(file);
  assert.deepEqual(after, before);
}

test("a fresh signed quote with no access to the buyer wallet, old orders or keys", async () => {
  const bill = await makeBill({ payer: undefined });
  const url = await seller(() => bill);
  const old = core.store.account, read = core.store.read, exclusive = core.store.exclusive;
  const fail = () => { throw Error("the buyer's store must stay closed"); };
  const initial = buyerFiles();
  try {
    core.store.account = core.store.read = core.store.exclusive = fail;
    const q = await quote(url,{ payee: payee.address.toLowerCase(), uses: 1 });
    assert.deepEqual([q.price,q.payee,q.paid,q.passUsed,q.uses,q.signed,q.boundToRequestKey],["0.004 BNB",payee.address,false,false,1,true,false]);
    assert.match(q.next,/--uses 1 --max "0.004 BNB"/);
    assert.match(q.fee,/extra/);
  } finally {
    Object.assign(core.store,{ account:old, read, exclusive });
  }
  assert.deepEqual(initial,buyerFiles());
  assert.equal(w.quotes,0);
});

test("quoting the same or a new request never spends a prepaid use or returns the old goods", async () => {
  const s = await open("0.001", { uses: 100 });
  const first = await quote(s.url, {data:"gas",uses:100});
  await buy(s.url,{data:"gas",payee:first.payee,uses:100,max});
  const initial = buyerFiles();
  const keys:string[]=[];
  for (const data of ["gas","more"]) {
    const q = await network((real,u,o) => {
      if (String(u) === s.url) {
        assert(!o.headers[PAYMENT]);
        assert.equal(o.body,data);
        keys.push(o.headers[PAYER]);
      }
      return real(u,o);
    }, ()=>quote(s.url,{data,payee:first.payee,uses:100}));
    assert(q.boundToRequestKey && !q.passUsed && !q.paid && !("goods" in q));
    assert(q.usesUntil && q.uses===100);
  }
  assert.equal(new Set(keys).size,2);
  assert(keys.every(k=>k && k!==me.address));
  assert.deepEqual(initial,buyerFiles());
  assert.deepEqual([payments(),s.worked()],[1,1]);
  await assert.rejects(buy(s.url,{data:"gas",payee:payee.address}),/bill names/);
  await assert.rejects(buy(s.url,{data:"more",payee:payee.address}),/bill names/);
  await assert.rejects(buy(s.url,{data:"more",uses:1}),/bill covers/);
  unchangedAfterRefusal(initial);
  const next:any=await buy(s.url,{data:"more",payee:first.payee,uses:100});
  assert.match(next.pass,/2 of 100 used/);
  assert.deepEqual([payments(),s.worked()],[1,2]);
});

test("a seller on two addresses cannot cause an accidental second pass purchase with a pinned payee", async () => {
  const a = await open("0.001",{uses:100}), b=await open("0.001",{uses:100});
  const {payee,uses}=await quote(a.url);
  await buy(a.url,{payee,uses,max,data:"one"});
  const before = await core.status();
  assert.equal(before.passes?.[0]?.payee,payee);
  assert.equal(before.passes?.[0]?.shop,a.url);
  const initial = buyerFiles();
  const fresh = await quote(b.url,{payee,uses});
  assert.equal(fresh.uses,100);
  assert.deepEqual(initial,buyerFiles());
  await assert.rejects(buy(b.url,{max,data:"two",payee,uses}),/another address.*--another-pass/);
  unchangedAfterRefusal(initial);
  assert.deepEqual([a.worked(),b.worked(),payments()],[1,0,1]);
  await buy(b.url,{max,data:"two",payee,uses,anotherPass:true});
  assert.deepEqual([a.worked(),b.worked(),payments()],[1,1,2]);
});

test("wrong payee and changed pass size stop a new order before paying", async ()=>{
  const s = await open("0.001",{uses:2});
  const {payee:expected}=await quote(s.url);
  for(const options of [{payee:payee.address},{payee:expected,uses:100},{payee:expected,uses:1}]) {
    await assert.rejects(quote(s.url, options),/bill (names|covers)/);
    await assert.rejects(buy(s.url, {...options,max}),/bill (names|covers)/);
  }
  assert.deepEqual([s.worked(),payments(),w.txs.size],[0,0,0]);
});

test("invalid expectations never reach a shop",async()=>{
  let visits=0;
  const url=await serve((_,res)=>{visits++;res.end();});
  for(const pin of [{payee:"broken"},{uses:0},{uses:1.2},{uses:10001},{uses:NaN}]) {
    await assert.rejects(quote(url,pin),/Give/);
    await assert.rejects(buy(url,{...pin,max}),/Give/);
  }
  await assert.rejects(buy(url,{anotherPass:true,max}),/name the payee/);
  assert.equal(visits,0);
});

test("no quote from free goods, a redirect or an unsigned error", async()=>{
  let hits=0;
  for(const status of [200,302,404,500]){
    const url=await serve((_,res)=>{hits++;res.writeHead(status,{location:"/other"}).end("no bill");});
    await assert.rejects(quote(url),/No signed price|does not answer/);
  }
  assert.equal(hits,4);
  assert.equal(payments(),0);
});

test("bad signature, wrong request key and expired prices never appear as verified", async()=>{
  const valid=await makeBill({payer:undefined});
  let bill:any={...valid,text:"changed"};
  const url=await seller(()=>bill);
  await assert.rejects(quote(url),/signature is wrong/);
  bill=await makeBill({payer:me.address});
  await assert.rejects(quote(url),/different buyer/);
  const now=Math.floor(Date.now()/1000);
  bill=await makeBill({payer:undefined,issuedAt:now-7200,expiresAt:now-3500});
  await assert.rejects(quote(url),/expired/);
  assert.equal(payments(),0);
});

test("two simultaneous orders for one named seller on different URLs buy one pass", async () => {
  const a = await open("0.001", {uses:100}), b = await open("0.001", {uses:100});
  const { payee, uses } = await quote(a.url);
  // Return both bills together, before the buyer starts either payment.
  let release!: () => void, bills = 0;
  const ready = new Promise<void>(resolve => { release = resolve; });
  const result = await network(async (real, url, options) => {
    const response = await real(url, options);
    if ([a.url,b.url].includes(String(url)) && response.status === 402) {
      if (++bills === 2) release();
      await ready;
    }
    return response;
  }, () => Promise.allSettled([
    buy(a.url, {data:"first", max, payee, uses}),
    buy(b.url, {data:"second", max, payee:payee.toLowerCase(), uses}),
  ]));
  assert.equal(bills,2);
  assert.equal(result.filter(r=>r.status==="fulfilled").length,1);
  const refused = result.find(r=>r.status==="rejected");
  assert(refused && refused.status==="rejected");
  assert.match(refused.reason.message,/another address.*--another-pass/);
  assert.equal(payments(),1);
  assert.equal(a.worked()+b.worked(),1);
});
