import { test, expect } from '@playwright/test';

test('真实配置先等待预算，批准与停止均显式确认；未确认零写请求', async ({page,baseURL}, info) => {
 const user={id:1,username:'admin_demo',display_name:'合成管理员',role_code:'admin',data_scope:'all',unread_notification_count:0};
 let budget=null;const mutations=[];
 const status=()=>({mode:'real',configured:true,budget,models:{chat:'qwen-plus',embedding:'text-embedding-v4',rerank:'gte-rerank-v2',vision:'qwen3.5-ocr'},capabilities:['chat','embedding','rerank','vision'].map(capability=>({capability,configured:true,model:capability==='chat'?'qwen-plus':'explicit-model',reason:null})),source_policy:'synthetic_only',index_status:'requires_rebuild',can_manage:true});
 await page.addInitScript(sess=>localStorage.setItem('tc_auth_session_v1',JSON.stringify(sess)),{token:'synthetic',user});
 await page.route('**/*',async route=>{
  const url=new URL(route.request().url());if(url.origin!==baseURL)return route.abort();
  if(!url.pathname.startsWith('/api/'))return route.continue();
  const p=url.pathname.replace('/api/v1','');const ok=data=>route.fulfill({json:{code:0,message:'ok',data,request_id:'test'}});
  if(p==='/auth/me')return ok(user);
  if(p==='/health')return ok({infrastructure:{},ai_mode:'real',ai_runtime:{mode:'real',configured:true,budget_status:budget?.status??'not_approved',index_status:'requires_rebuild'}});
  if(p==='/capabilities')return ok({features:['access:v1','nav:skills','models:v1'],actions:['models:manage']});
  if(p==='/notifications')return ok({unread_count:0,items:[]});
  if(p==='/skills')return ok({items:[]});
  if(p==='/admin/model-routes')return ok({items:[],endpoints:[],total:0,page:1,page_size:100,can_manage:true});
  if(p==='/admin/model-runtime')return ok(status());
  if(p==='/admin/model-runtime/budgets'){
   mutations.push(p);expect(route.request().postDataJSON()).toEqual({budget:'2.50',call_limit:null,confirmed:true});
   budget={batch_id:2,status:'approved',budget:'2.50',spent:'0',reserved:'0',call_limit:null,calls_claimed:0};return ok(status());
  }
  if(p==='/admin/model-runtime/stop'){mutations.push(p);expect(route.request().postDataJSON()).toEqual({confirmed:true});budget.status='stopped';return ok(status());}
  return ok({items:[],total:0});
 });
 await page.goto('/skills?tab=models');
 const panel=page.getByLabel('真实模型运行配置');
 await expect(panel).toContainText('等待预算批准');
 await expect(panel).toContainText('需要重建');expect(mutations).toEqual([]);
 await panel.getByRole('button',{name:'批准2.5元预算并启用'}).click();
 await expect(page.getByRole('dialog')).toContainText('不自动续费');expect(mutations).toEqual([]);
 await page.getByRole('button',{name:'取消',exact:true}).click();expect(mutations).toEqual([]);
 await panel.getByRole('button',{name:'批准2.5元预算并启用'}).click();
 await page.getByRole('dialog').getByRole('button',{name:'确认',exact:true}).click();
 await expect(panel).toContainText('批次 2');
 await panel.getByRole('button',{name:'停止真实调用'}).click();
 expect(mutations).toHaveLength(1);
 await page.getByRole('dialog').getByRole('button',{name:'确认',exact:true}).click();
 await expect(panel).toContainText('状态 stopped');expect(mutations).toHaveLength(2);
 expect(await page.evaluate(()=>[innerWidth,innerHeight,devicePixelRatio,visualViewport.scale])).toEqual([1920,1080,1,1]);
 await page.screenshot({path:info.outputPath('real-runtime-stopped.png'),animations:'disabled'});
});
