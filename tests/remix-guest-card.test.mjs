import test from 'node:test';
import assert from 'node:assert/strict';
import {readGuestCard} from '../src/remix/guestCard.ts';

test('guest HTTP card starts one loopback daemon per VM, fetches edited bytes on every view', async () => {
  let starts = 0, text='明信片';
  const reads=[];
  const vm={
    async exec(bin,[flag,cmd]) {
      starts++; assert.equal(bin,'sh'); assert.equal(flag,'-c'); assert.match(cmd, /127\.0\.0\.1:8719 -h \/site\/card/);
      return {exitCode:0,stdout:'',stderr:''};
    },
    async fetch(url) {
      reads.push(url);
      return new Response(url.endsWith('.html')?text:'body { color: teal }');
    },
  };
  const a=await readGuestCard(vm); text='改好了'; const b=await readGuestCard(vm);
  assert.equal(starts,1);
  assert.equal(a.html,'明信片'); assert.equal(b.html,'改好了');
  assert.equal(a.css,'body { color: teal }');
  assert.deepEqual(reads, Array(2).fill(['http://127.0.0.1:8719/index.html','http://127.0.0.1:8719/style.css']).flat());
});

test('missing httpd or VM transport fails without external requests', async () => {
  await assert.rejects(readGuestCard({}),/HTTP 接口/);
  const vm={async exec(){return {exitCode:69,stderr:'HTTPD_UNAVAILABLE',stdout:''}}, async fetch(){assert.fail('unexpected fetch')}};
  await assert.rejects(readGuestCard(vm),/没有 httpd/);
});

test('guest HTTP card rejects stale responses, oversized bodies and closed sessions', async () => {
  const vm={async exec(){return {exitCode:0,stdout:'',stderr:''}}, async fetch(){return new Response('oops',{status:404})}};
  await assert.rejects(readGuestCard(vm),/404/);
  vm.fetch=async()=>new Response('A'.repeat(65537));
  await assert.rejects(readGuestCard(vm),/太大/);
  await assert.rejects(readGuestCard(vm,AbortSignal.abort()),{name:'AbortError'});
});

let sdk;
try { sdk = await import('unkernel/node'); }
catch (e) { if (e.code !== 'ERR_MODULE_NOT_FOUND' || !e.message.includes("Cannot find package 'unkernel'") ||
  process.env.REQUIRE_KERNEL === '1' || process.env.npm_lifecycle_event === 'test:linux:required') throw e; }
test('serve a real mounted card over guest loopback', {skip:!sdk, timeout:45000}, async ()=>{
  const vm = await sdk.createKernel({memoryMiB:96,cpus:1,mounts:{'/site/card':{'index.html':'<b>Linux card</b>', 'style.css':'b{color:green}'}}});
  try {
    const data = await readGuestCard(vm,undefined,async()=>new Uint8Array(await (await import('node:fs/promises')).readFile(new URL('../public/lab/card-httpd',import.meta.url))));
    assert.equal(data.html,'<b>Linux card</b>'); assert.equal(data.css,'b{color:green}');
  } finally {await vm.stop();}
});

test('an image without httpd mounts the standalone service on demand', async()=>{
  const events=[];
  const vm={
    async exec(bin,args){
      events.push([bin,...args].join(' '));
      return args[1].includes('--list') ? {exitCode:69,stderr:'HTTPD_UNAVAILABLE',stdout:''} : {exitCode:0,stdout:'',stderr:''};
    },
    async mount(path,tree,opt){events.push(path);assert.deepEqual(tree.server,new Uint8Array([1,2]));assert.ok(opt.readOnly);return {async unmount(){events.push('unmount')}}},
    async fetch(url){return new Response(url.endsWith('.html')?'HELLO':'');},
  };
  const data=await readGuestCard(vm,undefined,async()=>new Uint8Array([1,2]));
  assert.equal(data.html,'HELLO');assert.equal(events.at(-1),'unmount');assert.ok(events.some(s=>s.includes('chmod 500')));
});
