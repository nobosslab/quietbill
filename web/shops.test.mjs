import { test } from "node:test";
import assert from "node:assert/strict";
import { offer, directory, command } from "./shops.ts";

const shop = { sells: "Calendar", issue: "https://github.com/nobosslab/quietbill/issues/1", open: true,
  url: "https://seller.example/ask", ask: "today's events", price: "0.001 BNB", payment: "0x" + "0".repeat(64) };
const at = "2026-12-26T04:50:00Z";
const now = Date.parse(at) + 600000;
const unpaid = { ...shop, issue: shop.issue + "2", payment: null, requests: 5 };
const snapshot = { at, shops: [shop, unpaid] };

test("open shops are separate from our purchases", () => {
  const d = directory(snapshot, now);
  assert.equal(d.open, 2);
  assert.equal(d.paid, 1);
  assert.equal(d.shops[0].payment, shop.payment);
});
test("an older or future report never labels a shop open", () => {
  for (const t of [now + 3600000, now - 3600000]) assert.equal(directory(snapshot, t).open, null);
});
test("keep static evidence on an incomplete or broken response", () => {
  for (const change of [{at:"bad"}, {shops:[]}, {shops:[shop,shop]}, {shops:[{...shop,payment:"invalid"}]},
    {shops:[{...shop,issue:"https://seller.example"}]}, {shops:[{...shop,open:"false"}]}])
    assert.throws(()=>directory({...snapshot,...change},now));
});
test("render ordinary HTTPS addresses and sample text only", () => {
  assert.deepEqual(offer(shop), {url:shop.url, ask:shop.ask});
  for (const url of ["https://user@seller.example/", "http://example.org", "relative", "https://bad example.com"])
    assert.equal(offer({...shop,url}), null);
  assert.equal(offer({...shop,ask:"two\nlines"}), null);
});
test("offer includes the complete command and keeps the request a single argument", () => {
  const cmd = command({ url: "https://seller.example/ask", ask: "today's events" });
  assert.equal(cmd, "quietbill quote 'https://seller.example/ask' --data 'today'\\''s events' --uses 1");
  assert.equal(command({ url: shop.url, ask: '{"day":1}' }), "quietbill quote 'https://seller.example/ask' --data '{\"day\":1}' --uses 1");
});

test("carry the public payee and size of the pass into a quote, never a purchase", () => {
  const payee = "0x" + "5c".repeat(20);
  const pass = {...unpaid,requests:100,payee};
  const text = command(pass);
  assert.match(text, /^quietbill quote /);
  assert.equal(command(pass,true), "npx github:nobosslab/" + text);
  assert.ok(text.endsWith("--payee "+payee+" --uses 100"));
  assert.doesNotMatch(text,/--max|--link|--send|--again|--another-pass/);
  for(const change of [{payee:"0x00"}, {payee:payee+" nor"}, {requests:0},{requests:2.5},{requests:10001},{requests:"2"},
    {ask:"\u2028"}, {url:shop.url+"#x"}, {ask:"outside\u202e"}]){
    assert.equal(offer({...pass,...change}), null);
    assert.throws(()=>command({...pass,...change}));
  }
});
