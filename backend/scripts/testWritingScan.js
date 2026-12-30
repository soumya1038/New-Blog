const assert = require('node:assert/strict');
const { once } = require('node:events');
const express = require('express');
const { setTimeout: delay } = require('node:timers/promises');
const { createScanHandler, parseReview } = require('../services/writingScan');

const content = 'She go to the store. I see teh clouds.';
const review = {
  style: 'uncertain', explanation: 'Short passage.',
  suggestions: [
    { kind:'grammar', original:'She go', replacement:'She goes', why:'Agreement' },
    { kind:'spelling', original:'teh', replacement:'the', why:'Spelling' },
    { kind:'voice', original:'She go to', replacement:'She travels to', why:'Overlap' },
    { kind:'voice', original:'store', replacement:'<script>', why:'Unsafe' },
    { kind:'wording', original:'unknown', replacement:'added', why:'Missing' },
  ]
};
assert.equal(parseReview(content,JSON.stringify(review)).suggestions.length,2);
assert.throws(() => parseReview(content,'not json'));
assert.throws(() => parseReview(content,JSON.stringify({...review,style:'AI-like'})));
const natural = {kind:'natural',original:content,replacement:'She goes shopping. I can see clouds.',why:'Simpler phrasing'};
const rewrite = parseReview(content, JSON.stringify({...review,style:'AI-like',suggestions:[...review.suggestions,natural]}));
assert.equal(rewrite.suggestions.length,1);
assert.equal(rewrite.suggestions[0].kind,'natural');
assert.throws(() => parseReview(content,JSON.stringify({...review, suggestions:[review.suggestions[4]]})));

async function run() {
  const app = express();
  app.use(express.json());
  let active=0, peak=0, mode='ok';
  const provider = { chat: { completions: { async create(payload, options) {
    assert.equal(payload.messages[1].content,content);
    assert.equal(options.maxRetries,0);
    active++;
    peak=Math.max(peak,active);
    try {
      await delay(250);
      if(mode==='timeout') throw Error('timeout');
      if(mode==='limit') throw Object.assign(Error('rate'),{status:429});
      return { choices:[{message:{content:JSON.stringify(review)}}], usage:{total_tokens:84} };
    } finally { active--; }
  } } } };
  app.post('/scan/:user', (req,res,next) => { req.user={_id:req.params.user}; next(); }, createScanHandler(provider,100));
  const server = app.listen(0,'127.0.0.1');
  await once(server,'listening');
  try {
    const url = 'http://127.0.0.1:' + server.address().port + '/scan/';
    const request = async (id, input=content) => {
      const start=performance.now();
      const response=await fetch(url+id, {method:'POST', headers:{'Content-Type':'application/json'},body:JSON.stringify({content:input})});
      const data=await response.json();
      if(response.ok) assert.equal(data.tokens,84);
      return {ms:Math.round(performance.now()-start),status:response.status};
    };
    for (const invalid of [' ',{},'a'.repeat(12001)]) assert.equal((await request(0,invalid)).status,400);
    mode='timeout';
    assert.equal((await request(0)).status,502);
    mode='limit';
    assert.equal((await request(0)).status,429);
    mode='ok';
    assert.deepEqual((await Promise.all([request(0),request(0)])).map(r=>r.status).sort(),[200,429]);
    for (const n of [10,100,200]) {
      peak=0;
      const started=performance.now();
      const startCPU=process.cpuUsage();
      const results=await Promise.all(Array.from({length:n},(_,i)=>request(i)));
      const elapsed=performance.now()-started;
      const cpu=process.cpuUsage(startCPU);
      const ok=results.filter(r=>r.status===200).sort((a,b)=>a.ms-b.ms);
      const limited=results.filter(r=>r.status===429).length;
      assert.equal(ok.length+limited,n);
      assert(peak<=100);
      if(n<=100) assert.equal(ok.length,n);
      console.log({n,peak,success:ok.length,limited,p95ms:ok[Math.ceil(ok.length*.95)-1].ms,
        successfulRps:Math.round(ok.length*1000/elapsed),rssMB:Math.round(process.memoryUsage().rss/1048576),
        cpuMs:Math.round((cpu.user+cpu.system)/1000)});
    }
  } finally { server.close(); }
}
run().catch(error => { console.error(error); process.exitCode=1; });
