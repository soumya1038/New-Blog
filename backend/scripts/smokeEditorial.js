// Starts a disposable, loopback-only MongoDB. No application URI or provider is used.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const mongoose = require('mongoose');
const express = require('express');
const { randomUUID } = require('crypto');
const { setTimeout: delay } = require('timers/promises');

async function run() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'editorial-test-'));
  const port = 31000 + Math.floor(Math.random() * 8000);
  const db = spawn(process.env.MONGOD_BIN || 'mongod', ['--dbpath', dir, '--port', String(port), '--bind_ip', '127.0.0.1'],
    { windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'] });
  let ready = false;
  db.stdout.on('data', chunk => { if (chunk.toString().includes('Waiting for connections')) ready = true; });
  let server;
  try {
    for (let i = 0; i < 200 && !ready && db.exitCode === null; i++) await delay(100);
    assert(ready, 'isolated mongod did not start');
    await mongoose.connect('mongodb://127.0.0.1:' + port + '/editorial_test', { serverSelectionTimeoutMS: 3000 });
    // Stub delivery only. Exercise real controllers, models and queries.
    const queue = require.resolve('../jobs/queueService');
    require.cache[queue] = { exports: { enqueueSearchIndexRefresh: async () => {}, enqueueEmailJob: async () => {} } };
    require('../models/Product');
    const User = require('../models/User');
    const prefs = require('../services/readingPreferences');
    const tickets = require('../controllers/supportController');
    process.env.ENCRYPTION_KEY = randomUUID() + randomUUID();
    process.env.JWT_SECRET = randomUUID() + randomUUID();
    delete process.env.REDIS_URL;
    const jwt = require('jsonwebtoken');
    const app = express();
    const ai = require.resolve('../utils/openai');
    require.cache[ai] = { exports: { chat: { completions: { create: async () => ({
      choices: [{ message: { content: JSON.stringify({style:'uncertain',explanation:'Short passage',suggestions:[]}) } }]
    }) } } } };
    app.use(express.json());
    for (const name of ['blog', 'article', 'short', 'draft', 'support', 'ai']) {
      app.use('/api/' + (['support','ai'].includes(name) ? name : name+'s'), require('../routes/' + name + 'Routes'));
    }
    const users = ['author','reader','other'].map(username => ({ _id: new mongoose.Types.ObjectId(), username, email: username + '@example.test' }));
    await User.collection.insertMany(users);
    app.use((req, res, next) => { req.user = users[Number(req.get('viewer'))]; next(); });
    const wrap = fn => (req, res, next) => fn(req,res).catch(next);
    app.put('/hide/:id', wrap(prefs.hide));
    app.get('/hidden', wrap(prefs.read));
    app.delete('/undo/:entry', wrap(prefs.undo));
    app.post('/support/:id', wrap(tickets.blogRequest));
    for (const kind of ['Blog','Article','Short']) {
      const k = kind.toLowerCase();
      const c = require('../controllers/' + k + 'Controller');
      app.post('/' + k, c['create' + kind]);
      app.put('/' + k + '/:id', c['update' + kind]);
      app.get('/' + k, c['get' + kind + 's']);
      app.get('/' + k + '/:id', c['get' + kind]);
      if (k !== 'short') app.get('/' + k + '/:id/related', c['getRelated' + kind + 'Content']);
    }
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const request = async (url, method = 'GET', body, viewer=0, status=200) => {
      const res = await fetch('http://127.0.0.1:' + server.address().port + url, {
        method, headers: { 'Content-Type': 'application/json', viewer: String(viewer) }, body: JSON.stringify(body)
      });
      const raw = await res.text();
      assert.equal(res.status, status, method + ' ' + url + ' returned ' + res.status + ' ' + raw.slice(0,200));
      return raw ? JSON.parse(raw) : null;
    };
    const token = jwt.sign({ id: String(users[1]._id), tokenType: 'access', authVersion: 0 }, process.env.JWT_SECRET, {expiresIn:120});
    const apiCall = async (route, status, body, auth=true, method='POST') => {
      const res = await fetch('http://127.0.0.1:' + server.address().port + '/api' + route, {
        method, headers: { 'Content-Type':'application/json', ...(auth ? {Authorization:'Bearer '+token} : {}) },
        body:JSON.stringify(body)
      });
      const raw = await res.text();
      assert.equal(res.status,status,route + ' ' + raw.slice(0,130));
      if (status === 200 || status === 201) return JSON.parse(raw);
    };
    await apiCall('/ai/scan',401,{content:'Some text'},false);
    await apiCall('/ai/scan',200,{content:'Some text'});
    await apiCall('/ai/generate-blog',404,{});
    await apiCall('/blogs/preferences',401,undefined,false,'GET');
    assert((await apiCall('/blogs/subcategories',200,undefined,false,'GET')).Technology.includes('Software'));
    await apiCall('/blogs/preferences',200,undefined,true,'GET');
    console.log('Route authentication, subcategories, scan and removed generator passed');
    const input = { title: 'Test writing', content: 'Some original prose.', category: 'Technology', subcategory: 'Software',
      subheading: 'A subtitle', videoUrls: ['https://youtu.be/123456789ab'], isDraft: true };
    const ids = {};
    for (const k of ['blog','article','short']) {
      const route = '/' + k;
      const create = async () => (await request(route, 'POST', input, 0, 201))[k];
      const draft = await create();
      const sibling = await create();
      const url = route + '/' + draft._id;
      ids[k] = draft._id;
      assert.equal(draft.subheading, input.subheading);
      await request(url, 'PUT', { subcategory: 'Recipes' }, 0, 400);
      await request(url, 'PUT', { videoUrls: ['javascript:alert(1)'] }, 0, 400);
      await request(url, 'PUT', { subheading: 'x'.repeat(141) }, 0, 400);
      await request(url, 'PUT', { subheading: 'forbidden' }, 1, 403);
      await request(url, 'PUT', { subheading: 'Updated', draftOnly: true });
      await request(url, 'PUT', { isScheduled: true, scheduledPublishDate: new Date(Date.now()+3600000) });
      await request(url, 'PUT', { draftOnly: true, isDraft: true }, 0, 409);
      await request(url, 'PUT', { isDraft: false, isScheduled: false });
      await request(url, 'PUT', { draftOnly: true, isDraft: true }, 0, 409);
      const published = (await request(url))[k];
      assert.equal(published.subheading,'Updated');
      assert.equal(published.subcategory, 'Software');
      assert.deepEqual(published.videoUrls, input.videoUrls);
      assert.equal(published.isDraft, false);
      assert.equal((await request(route + '/' + sibling._id))[k].isDraft, true);
      console.log(k, 'metadata, ownership, draft, schedule, publish and stale save passed');
    }
    await apiCall('/blogs/'+ids.blog+'/preferences',401,{},false,'PUT');
    await apiCall('/support/blogs/'+ids.blog,401,{},false);
    await apiCall('/support/blogs/'+ids.blog,400,{});
    await apiCall('/drafts?limit=100',200,undefined,true,'GET');
    const Blog = require('../models/Blog');
    await Blog.insertMany(Array.from({length:105}, (_,i) => ({author:users[1]._id, title:'Item '+i, content: 'x'.repeat(350) + '[test]', isDraft:true })));
    const firstPage = await apiCall('/drafts/editor?limit=100',200,undefined,true,'GET');
    assert.equal(firstPage.stats.all,105);
    assert.equal(firstPage.drafts.length,100);
    const lastPage = await apiCall('/drafts/editor?limit=100&cursor='+firstPage.nextCursor,200,undefined,true,'GET');
    assert.equal(lastPage.drafts.length,5);
    assert.equal(new Set([...firstPage.drafts,...lastPage.drafts].map(d=>d._id)).size,105);
    assert.equal((await apiCall('/drafts/editor?q=%5Btest%5D&filter=blogs',200,undefined,true,'GET')).drafts.length,50);
    assert.equal((await apiCall('/drafts/editor?q=%5B&filter=scheduled',200,undefined,true,'GET')).drafts.length,0);
    console.log('Draft summary, pagination, literal search, and filters passed');
    const hide = (scope, duration='24h', viewer=1, status=200) => request('/hide/'+ids.blog, 'PUT',
      { scope, duration, reason: 'Not relevant', detail: 'private detail' }, viewer, status);
    const feed = async (viewer=1) => (await request('/blog', 'GET', undefined, viewer)).blogs;
    await hide('post','always',0,403);
    const repeated = await Promise.all(Array.from({ length: 10 }, () => hide('post')));
    assert.equal(new Set(repeated.map(r => r.saved._id)).size,1);
    assert.equal((await feed()).length,0);
    assert.equal((await feed(2)).length,1);
    assert.equal((await request('/blog/'+ids.blog,'GET',undefined,1)).blog._id,ids.blog);
    const undo = (id, viewer=1) => request('/undo/'+id, 'DELETE', undefined, viewer,204);
    await undo(repeated[0].saved._id,2);
    assert.equal((await feed()).length,0);
    await undo(repeated[0].saved._id);
    assert.equal((await feed()).length,1);
    const unrelated = await request('/article', 'POST', { ...input, title:'Second writer', isDraft:false }, 2, 201);
    const relatedRoute = '/article/' + unrelated.article._id + '/related';
    assert((await request(relatedRoute, 'GET', undefined, 1)).related.length > 0);
    const author = await hide('author','always');
    assert.equal((await request(relatedRoute, 'GET', undefined, 1)).related.length, 0);
    assert.equal(author.saved.expiresAt,null);
    assert.equal((await request('/article','GET',undefined,1)).articles.length,1);
    assert.equal((await request('/blog?author='+users[0]._id,'GET',undefined,1)).blogs.length,1);
    await undo(author.saved._id);
    const topic = await hide('topic','12h');
    assert(Date.parse(topic.saved.expiresAt) - Date.now() <= 43200000);
    assert.equal((await request('/short','GET',undefined,1)).shorts.length,0);
    await require('../models/ReadingPreferences').updateOne({ _id: users[1]._id }, { $set: { 'hidden.0.expiresAt': new Date(0) } });
    assert.equal((await feed()).length,1);
    const ticket = { kind:'report', reason:'Other', detail:'Test report describing this post.', requestId:randomUUID() };
    await request('/support/'+ids.blog,'POST',ticket,0,403);
    const first = await request('/support/'+ids.blog,'POST',ticket,1,201);
    assert.equal((await request('/support/'+ids.blog,'POST',ticket,1)).referenceNumber, first.referenceNumber);
    await request('/support/'+ids.blog,'POST',{...ticket, kind:'feedback', reason:'Suggestion'},1,201);
    assert.equal(await require('../models/SupportRequest').countDocuments({blogId:ids.blog}),2);
    assert.equal((await feed()).length,1);
    const feedback = await apiCall('/support/blogs/'+ids.blog,201,{...ticket,kind:'feedback',reason:'Other',requestId:randomUUID()});
    assert(feedback.referenceNumber);
    const realHide = await apiCall('/blogs/'+ids.blog+'/preferences',200,{scope:'post',duration:'24h',reason:'Other'},true,'PUT');
    assert.equal((await apiCall('/blogs',200,undefined,true,'GET')).blogs.length,0);
    await apiCall('/blogs/preferences/'+realHide.saved._id,204,undefined,true,'DELETE');
    assert.equal((await apiCall('/blogs',200,undefined,true,'GET')).blogs.length,1);
    console.log('Reader isolation, retries, expiration, undo, profile, direct links and support passed');
  } finally {
    server?.close();
    await mongoose.disconnect();
    if (db.exitCode === null && db.pid) { const exit = once(db, 'exit'); db.kill(); await exit; }
    fs.rmSync(dir, {recursive:true, force:true, maxRetries:3});
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
