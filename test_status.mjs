import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {loadFeed, viewState, lateNote} from './status.mjs';

const manifest = JSON.parse(readFileSync(new URL('./assets.json', import.meta.url)));
const now = Date.parse('2026-12-30T21:10:00Z');
const live = 'https://brain.mikenittoli.com/emergency-heartbeat.json';
const stamp = minutes => new Date(now - minutes * 60_000).toISOString();
const batch = (age = 2, source = 'brain') => ({
  version: 1, source,
  assets: manifest.assets.filter(a => a.source === source).map(a => ({
    asset: a.id, source, status:'ok', checked_at:stamp(age), last_ok:stamp(age), last_change:stamp(65)
  }))
});
const response = (doc, status=200) => ({status, json:async () => doc});
const brain = manifest.assets.find(a => a.id === 'brain');

function fixture(first, backup = response(batch(15))) {
  const seen = [];
  const fetcher = async (url, opts) => {
    assert.equal(opts.credentials,'omit');
    assert.equal(opts.cache,'no-store');
    assert.equal(opts.redirect,'error');
    assert.ok(opts.signal);
    seen.push({url,signal:opts.signal});
    const result = url === live ? first : backup;
    return typeof result === 'function' ? result(opts.signal) : result;
  };
  return {seen, read: () => loadFeed(manifest, 'brain', fetcher, () => now)};
}

test('direct reply wins, even when it is reporting trouble or an old check',async () => {
  for (const [age,status,expected] of [[1,'ok','ok'],[1,'problem','problem'],[1,'not_reporting','not reporting'],
                                    [45,'ok','ok'],[46,'ok','not reporting']]) {
    const doc = batch(age);
    doc.assets.find(row => row.asset==='brain').status=status;
    const {seen,read}=fixture(response(doc));
    const rows=await read();
    assert.deepEqual(seen.map(x=>x.url),[live]);
    assert.equal(rows.brain.via,'Brain directly');
    assert.equal(rows.brain.checked_at,stamp(age));
    assert.equal(viewState(brain,rows.brain,now,manifest.stale_minutes).status,expected);
    assert.equal(viewState(brain,rows.brain,now+46*60_000,manifest.stale_minutes).status,'not reporting');
  }
});

test('a viewer clock a little slow still uses the direct check',async () => {
  const {seen,read}=fixture(response(batch(-2)));
  const rows=await read();
  assert.equal(seen.length,1);
  assert.equal(rows.brain.via,'Brain directly');
  assert.equal(viewState(brain,rows.brain,now,manifest.stale_minutes).status,'ok');
});

test('a slow response body expires and the fallback has its own signal',async () => {
  const {read,seen}=fixture(signal=>({status:200,json:()=>new Promise((_,reject)=>{
    signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
  })}));
  const start=performance.now();
  const rows=await read();
  assert.ok(performance.now()-start>=2900);
  assert.equal(seen.length,2);
  assert.equal(seen[0].signal.aborted,true);
  assert.equal(seen[1].signal.aborted,false);
  assert.match(seen[1].url,/\/heartbeat-brain\/heartbeat.json\?t=/);
  assert.equal(rows.brain.via,'GitHub copy');
  assert.equal(rows.brain.checked_at,stamp(15));
});

test('invalid live evidence falls back as a whole',async () => {
  for (const mutate of [
    b=>b.version=2, b=>b.source='mac', b=>b.assets.pop(), b=>b.assets[0]=b.assets[1],
    b=>b.assets[0].asset='unknown', b=>b.assets[0].source='mac', b=>b.assets[0].status='warning',
    b=>b.assets.find(a=>a.asset==='brain').status='paused', b=>b.assets[0].checked_at=stamp(-6),
    b=>b.assets[0].checked_at='yesterday', b=>b.assets[0].last_ok=stamp(-6),
    b=>b.assets[0].last_change=42, b=>b.assets[0].other='unexpected'
  ]) {
    const doc=batch();
    mutate(doc);
    const rows=await fixture(response(doc)).read();
    assert.equal(rows.brain.via,'GitHub copy',String(mutate));
  }
});

test('unreadable or denied direct check uses the copy and preserves its age',async () => {
  for (const failure of [()=>{throw new TypeError('CORS')},response(batch(),403),
                         {status:200,json:async()=>{throw new SyntaxError()}}]) {
    const rows=await fixture(failure,response(batch(80))).read();
    assert.equal(rows.brain.checked_at,stamp(80));
    assert.equal(rows.brain.via,'GitHub copy');
    assert.equal(viewState(brain,rows.brain,now).status,'not reporting');
    assert.match(lateNote(manifest,rows,now),/outside copy/);
  }
});

test('neither reachable leaves Brain not reporting and the Mac independent',async () => {
  const fail=()=>{throw new TypeError('offline')};
  const rows=await fixture(fail,fail).read();
  assert.equal(viewState(brain,rows.brain,now).status,'not reporting');
  assert.deepEqual(rows,{});
  const mac=await loadFeed(manifest,'mac',async url=>{
    assert.match(url,/\/heartbeat-mac\//);
    const doc=batch(5,'mac');
    Object.assign(doc.assets[0],{status:'warning',free_gib:8});
    return response(doc);
  },()=>now);
  const state=viewState({id:'mac',source:'mac'},mac.mac,now);
  assert.equal(state.status,'warning');
  assert.equal(state.freeGiB,8);
  assert.equal(mac.mac.checked_at,stamp(5));
});
