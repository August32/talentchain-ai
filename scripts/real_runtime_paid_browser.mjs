import {createRequire} from 'node:module';
import {readFileSync,writeFileSync,existsSync,mkdirSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const require=createRequire(path.join(root,'frontend/package.json'));
const {chromium,expect}=require('@playwright/test');
const out=path.join(root,'.standard-local/real-runtime/paid-250');mkdirSync(out,{recursive:true});
const resultFile=path.join(out,'browser-analytics.json');
if(existsSync(resultFile))throw Error('Existing paid result retained; no automatic repeat');
const account=JSON.parse(readFileSync('D:/TalentChain-Standard/private/interview-demo.json','utf8')).accounts.hr;
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
 const page=await browser.newPage({viewport:{width:1920,height:1080},deviceScaleFactor:1});
 await page.goto('http://127.0.0.1:5173/login');
 await page.locator('#login-username').fill(account.username);await page.locator('#login-password').fill(account.password);
 await page.locator('form button[type="submit"]').click();await page.waitForURL(u=>!u.pathname.includes('login'));
 await page.goto('http://127.0.0.1:5173/analytics');
 const result=await page.evaluate(async(account)=>{
  const login=await fetch('/api/v1/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(account)});
  const token=(await login.json()).data.access_token;
  const records=[];
  for(let i=0;i<2;i++){
   const body={question:i===0?'当前在职人才部门分布，说明分母和未知项。':'沿用上一问口径，说明占比和未知项。'};
   if(i===0)body.scope={metric:'structure',population:'active'};
   else{body.session_id=records[0].events.meta.session_id;body.previous_message_id=records[0].events.meta.message_id;}
   const began=Date.now();const response=await fetch('/api/v1/ask-data/stream',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token,'Idempotency-Key':'runtime250-analytics-'+i},body:JSON.stringify(body)});
   const raw=await response.text();const events={};let text='';
   for(const frame of raw.split('\n\n'))if(frame.startsWith('event: ')){const split=frame.indexOf('\ndata: ');const name=frame.slice(7,split);const data=JSON.parse(frame.slice(split+7));events[name]=data;if(name==='delta')text+=data.content||'';}
   records.push({http:response.status,events,text,latency_ms:Date.now()-began});
   if(!events.done)break;
  }
  return records;
 },account);
 writeFileSync(resultFile,JSON.stringify(result,null,2));
 expect(result).toHaveLength(2);for(const r of result){expect(r.events.done).toBeTruthy();expect(r.text).toContain('分母：14');expect(r.text).toContain('不表示部门字段为空的记录被排除');}
 expect(result[0].events.chart_data.rows).toEqual(result[1].events.chart_data.rows);
 await page.screenshot({path:path.join(out,'analytics-real-page.png')});
 console.log(JSON.stringify({realBrowserToNormalAPI:true,questions:2,sameRows:true,latency_ms:result.map(x=>x.latency_ms)}));
}finally{await browser.close();}
