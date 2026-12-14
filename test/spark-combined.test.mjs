import test from 'node:test';
import assert from 'node:assert/strict';
import {preparePilot,prepareReservationPilot} from '../staging/spark-pilot-index.mjs';
import {balanceId} from '../staging/spark-reservation-seed.mjs';
import {readPharmacy} from '../staging/rep-pilot-view.mjs';
import {sources} from './spark-combined.fixture.mjs';
test('same approved source powers the price-free view and canonical stock',async()=>{
 const {spec,store}=sources(),{plan,ledger}=await prepareReservationPilot(spec,store);
 assert.deepEqual(plan,await preparePilot(spec,store));
 const view=readPharmacy(plan.rows[0].data);
 assert.deepEqual(view.rows.map(r=>r.totalPurchased),[4,4,4,4]);
 for(const r of view.rows){
  const key=await balanceId(view.code,r.productKey,r.batch);
  const b=ledger.stock.find(s=>s.id===key);
  assert.ok(b);assert.equal(b.data.pharmacyId,plan.rows[0].id);
  assert.deepEqual(Object.keys(b.data).sort(),['approved','pharmacyId','pilotGeneration','repKey','repUid','totalPurchased']);
  assert.equal(b.data.totalPurchased,r.totalPurchased);
 }
 assert.equal(ledger.holds.length,0);
 assert.deepEqual(ledger.finance[0].tiers[1].data,{start:1,end:4,prefixMicros:1e6,unitMicros:2e6});
});
test('ambiguous pricing holds finance but does not reject a purchased batch',async()=>{
 const {spec,store}=sources(true),{ledger}=await prepareReservationPilot(spec,store);
 assert.equal(ledger.stock.length,4);assert.equal(ledger.finance.length,0);assert.equal(ledger.holds.length,4);
});
test('builder rejects incomplete manifests before producing reservable stock',async()=>{
 const {spec,store}=sources();const read=store.readManifest;store.readManifest=async id=>({...await read(id),records:9});
 await assert.rejects(prepareReservationPilot(spec,store),/incomplete-source-snapshot/);
});
