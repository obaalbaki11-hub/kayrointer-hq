import { test } from 'node:test';
import assert from 'node:assert/strict';
import { body } from '../src/util.js';
test('JSON readers bound streamed bytes before buffering an oversized body',async()=>{
  let canceled=false;
  const stream=new ReadableStream({pull(controller){controller.enqueue(new Uint8Array(64));},cancel(){canceled=true;}});
  const request=new Request('https://example.test',{method:'POST',body:stream,duplex:'half'});
  await assert.rejects(()=>body(request,100),e=>e.status===413);
  assert.equal(canceled,true);
});
test('JSON readers preserve multibyte text split across transport chunks',async()=>{
  const bytes=new TextEncoder().encode(JSON.stringify({name:'مرحبا'}));let at=0;
  const stream=new ReadableStream({pull(c){if(at<bytes.length)c.enqueue(bytes.slice(at,++at));else c.close();}});
  assert.deepEqual(await body(new Request('https://example.test',{method:'POST',body:stream,duplex:'half'}),200),{name:'مرحبا'});
});
