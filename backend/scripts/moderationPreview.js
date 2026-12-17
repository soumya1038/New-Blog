// Browser fixture for the isolated smoke process only. Serves no development credentials.
const { build } = require('esbuild');
const path = require('node:path');
const assert = require('node:assert/strict');
module.exports = async ({ app, origin, token }, admin, seller) => {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.equal(require('mongoose').connection.name, 'moderation_test');
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  const { outputFiles } = await build({
    stdin: {
      loader: 'jsx',
      resolveDir: path.resolve(__dirname, '../../redirect/src'),
      contents: `
      import React from 'react';
      import {createRoot} from 'react-dom/client';
      import {Routes,Route,BrowserRouter} from 'react-router-dom';
      import {AuthContext} from './context/AuthContext';
      import './styles/design-tokens.css';
      import Moderation from './pages/Moderation';
      import SellerVerification from './pages/Moderation/SellerVerification';
      import api from './services/api';
      const staff=location.pathname.startsWith('/admin');
      api.defaults.baseURL='/api';
      api.defaults.headers.common.Authorization='Bearer '+(staff?'${token(admin)}':'${token(seller)}');
      createRoot(document.getElementById('app')).render(<AuthContext.Provider value={{user:{_id:staff?'${admin}':'${seller}'}}}>
      <BrowserRouter><Routes><Route path="/admin/moderation/:id?" element={<Moderation/>}/>
      <Route path="/seller/verification" element={<SellerVerification/>}/></Routes></BrowserRouter></AuthContext.Provider>);
    `,
    },
    bundle: true,
    loader: { '.js': 'jsx' },
    write: false,
    outdir: 'preview',
    define: { 'process.env': '{}', 'process.env.NODE_ENV': '"production"' },
  });
  app.use((req, res, next) => {
    if (req.headers.host !== new URL(origin).host) return res.sendStatus(403);
    res.set('Cache-Control', 'no-store');
    res.set(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' blob:; style-src 'self' 'unsafe-inline'"
    );
    next();
  });
  for (const file of outputFiles)
    app.get('/' + path.basename(file.path), (req, res) => res.type(path.extname(file.path)).send(file.text));
  app.get('/mobile', (req, res) =>
    res.send(
      '<!doctype html><title>Lekhon QC fixture</title><iframe title="Mobile review" width="390" height="680" src="/admin/moderation?view=queue"></iframe><iframe title="Mobile seller" width="390" height="680" src="/seller/verification"></iframe>'
    )
  );
  app.get(['/admin/moderation', '/admin/moderation/:id', '/seller/verification'], (req, res) =>
    res.send(
      '<!doctype html><title>Lekhon QC fixture</title><link rel="stylesheet" href="/stdin.css"><style>body{font:16px system-ui;background:var(--bg-primary)}*{box-sizing:border-box}</style><div id="app"></div><script src="/stdin.js"></script>'
    )
  );
  console.log(origin + '/admin/moderation?view=queue');
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, 300000);
    app.post('/finish', (req, res) => {
      res.sendStatus(204);
      clearTimeout(timer);
      resolve();
    });
  });
};
