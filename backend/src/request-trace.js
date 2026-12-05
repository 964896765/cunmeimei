'use strict';

const {randomUUID} = require('node:crypto');
const {performance} = require('node:perf_hooks');
const methods = new Set(['GET','HEAD','POST','PUT','PATCH','DELETE','OPTIONS']);

function traceRequest(req, res, log) {
  const id = randomUUID();
  res.setHeader('X-Request-Id',id);
  if(!log)return id;
  const started = performance.now();
  const requestPath = String(req.url||'').split('?',1)[0];
  const surface = requestPath.startsWith('/admin/api/')?'admin_api':
    requestPath.startsWith('/admin')?'admin_web':requestPath.startsWith('/api/')?'public_api':'other';
  const method = methods.has(req.method)?req.method:'OTHER';
  const scope=requestPath==='/admin/api/login'?'admin_login':/^\/api\/(?:v1\/)?auth\/sms\//.test(requestPath)?'sms':
    requestPath.startsWith('/api/v1/geo/')?'map':requestPath==='/api/v1/home'?'home':
    requestPath==='/api/v1/auth/wechat'?'wechat':undefined;
  const record = outcome => log({
    event:'http_request',requestId:id,surface,method,
    ...(scope?{scope}:{}),status:res.headersSent?res.statusCode:null,durationMs:Math.round(performance.now()-started),outcome
  });
  res.once('finish',()=>record('finished'));
  res.once('close',()=>{if(!res.writableFinished)record('aborted');});
  return id;
}

module.exports = {traceRequest};
