import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'frontend/package.json'));
const { chromium, expect } = require('@playwright/test');
const accounts = JSON.parse(readFileSync('D:/TalentChain-Standard/private/interview-demo.json', 'utf8')).accounts;
const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
 const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
 await page.goto('http://127.0.0.1:5173/login');
 const result = await page.evaluate(async (account) => {
  const base = 'http://127.0.0.1:8001/api/v1';
  const login = await fetch(base + '/auth/login', {method:'POST', headers:{'Content-Type':'application/json'},body:JSON.stringify(account)});
  if(login.status !== 200) return {login:login.status};
  const token = (await login.json()).data.access_token;
  const started = Date.now();
  const response = await fetch(base + '/training/plans/generate', {method:'POST', headers:{'Content-Type':'application/json','Authorization':'Bearer '+token,'Idempotency-Key':'smoke-real-training-20261217'},body:JSON.stringify({talent_id:24,baseline_assessment_id:3})});
  const body = await response.json();
  return {http:response.status,latency_ms:Date.now()-started,body};
 }, accounts.hr);
 writeFileSync(path.join(root,'.standard-local/model-smoke/browser-training.json'), JSON.stringify(result,null,2));
 expect(result.http).toBe(200);
 expect(result.body.data.plan.status).toBe('draft');
 console.log(JSON.stringify({realBrowserToFastAPI:true,http:result.http,plan_id:result.body.data.plan.id,approval_id:result.body.data.approval_id,status:result.body.data.plan.status,latency_ms:result.latency_ms}));
} finally { await browser.close(); }
