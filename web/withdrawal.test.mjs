// Synthetic public events only. No account keys, receipts or network access.
import { test } from "node:test";
import assert from "node:assert/strict";
import { custom, encodeAbiParameters, parseAbiParameters, parseAbiItem, toEventSelector, pad, toHex } from "viem";
import { checkWithdrawal, published, reportedAmounts } from "./withdrawal.ts";
import { POOL, RELAY, TOKENS } from "../src/chain.ts";

const extra="0x"+"7".repeat(40), token=TOKENS.BNB.id;
const topics=(event,...values)=>[toEventSelector(parseAbiItem(event)),...values.map(v=>pad(v))];
const log={transactionHash:published.transaction,blockNumber:published.block,blockHash:published.blockHash,removed:false};
const burn=(amount=published.released,t=token)=>({
  ...log,address:POOL,topics:topics("event Transacted(uint256[],uint256[],address indexed,uint256,address indexed)",t,extra),
  data:encodeAbiParameters(parseAbiParameters("uint256[],uint256[],uint256"),[[],[],amount]),
});
const relay=(net=published.received,fee=published.fee,gas=0n,t=token)=>({
  ...log,address:RELAY,topics:topics("event Relayed(address indexed,address indexed,uint256,address indexed,uint256,uint256)",t,extra,extra),
  data:encodeAbiParameters(parseAbiParameters("uint256,uint256,uint256"),[net,fee,gas]),
});
const receipt=(logs=[burn(),relay()])=>({...log,status:"success",logs});
const amounts={released:"0.00119213",received:"0.00113",fee:"0.00006213"};
test("report only the amounts of the published pool and relay events",()=>{
  assert.deepEqual(reportedAmounts(receipt()),amounts);
  assert.deepEqual(reportedAmounts(receipt([relay(),{...burn(),address:extra},burn()])),amounts);
});
test("require the stated transaction, location, success, emitters and one copy of each event",()=>{
  for (const change of [{status:"reverted"},{blockHash:"0x00"},{blockNumber:1n},{transactionHash:"0x00"}])
    assert.equal(reportedAmounts({...receipt(),...change}),undefined);
  for (const change of [{removed:true},{address:extra},{blockHash:"0x01"},{blockNumber:1n},{transactionHash:"0x02"}])
    for(const logs of [[burn(),{...relay(),...change}],[{...burn(),...change},relay()]])
      assert.equal(reportedAmounts(receipt(logs)),undefined);
  for(const logs of [[],[relay()],[burn()],[burn(),relay(),relay()],[burn(),burn(),relay()]])
    assert.equal(reportedAmounts(receipt(logs)),undefined);
});
test("a different net amount, fee, asset, gas allocation or pool amount cannot match",()=>{
  for(const logs of [[burn(1n),relay()],[burn(),relay(1n)],[burn(),relay(published.received-1n,published.fee+1n)],
      [burn(),relay(undefined,undefined,1n)],[burn(undefined,extra),relay()],[burn(),relay(undefined,undefined,0n,extra)]])
    assert.equal(reportedAmounts(receipt(logs)),undefined);
});
test("the checker asks only for the chain and the specific receipt",async()=>{
  const requested=[];
  const raw={...receipt(),status:"0x1",blockNumber:toHex(published.block),logs:receipt().logs.map(l=>({...l,blockNumber:toHex(l.blockNumber)}))};
  const transport=custom({request:async({method,params})=>{
    requested.push(method);
    if(method==="eth_chainId")return "0x38";
    assert.deepEqual(params,[published.transaction]);
    return raw;
  }},{retryCount:0});
  assert.deepEqual(await checkWithdrawal(transport),amounts);
  assert.deepEqual(requested,["eth_chainId","eth_getTransactionReceipt"]);
});
test("a different chain or a silent node cannot confirm anything",async()=>{
  assert.equal(await checkWithdrawal(custom({request:async()=>"0x1"})),undefined);
  await assert.rejects(checkWithdrawal(custom({request:async()=>{throw Error("offline")}},{retryCount:0})));
});
