import { test, expect } from '@playwright/test';

const roles = {
  employee: ['我的学习进度', 'dashboard assessments training knowledge'],
  hr: ['各部门人才分布', 'dashboard talents matching assessments training analytics knowledge approvals skills'],
  executive: ['各部门人才分布', 'dashboard talents matching analytics knowledge approvals'],
  admin: ['技能使用情况', 'dashboard talents matching assessments training analytics knowledge approvals skills admin'],
};

async function capture(page, info, name) {
  await page.evaluate(() => document.fonts.ready);
  const bounds = await page.evaluate(() => [
    screen.width, screen.height, innerWidth, innerHeight, devicePixelRatio,
    visualViewport.scale, document.documentElement.scrollWidth,
  ]);
  expect(bounds).toEqual([1920,1080,1920,1080,1,1,1920]);
  await page.screenshot({ path: info.outputPath(name + '.png'), animations: 'disabled' });
}

for (const [role,[heading,paths]] of Object.entries(roles)) {
  test(role, async ({ page, baseURL }, info) => {
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    const empty = {items:[], total:0, page:1, page_size:20};
    const user = {id:1, username:role, role_code:role, display_name:'陈安',
      data_scope:role === 'employee' ? 'self' : 'all', unread_notification_count:0};
    const data = {
      '/health': {},
      '/auth/login': {access_token:'synthetic', expires_in:3600, user},
      '/auth/demo-accounts': {enabled:false, accounts:[], default_password_hint:''},
      '/notifications': {...empty, unread_count:0},
      '/approvals': empty, '/assessments': empty, '/training/plans': empty,
      '/skills': [{skill_name:'人才画像',is_enabled:true,call_count:8}],
      '/admin/ai-call-logs': {...empty,summary:{total_calls:8,avg_latency_ms:540,error_rate:0}},
      '/talents/summary': {total:21, in_service:18, candidate_pool:3, core:6,
        departments:[{dept_id:1,dept_name:'研发部',in_service:18,candidate_pool:3}]},
      '/positions/shortage-alerts': [],
    };
    let fail = role === 'hr';
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== baseURL) return route.abort();
      if (!url.pathname.startsWith('/api/')) return route.continue();
      const path = url.pathname.replace('/api/v1','');
      if (!Object.hasOwn(data,path)) {
        errors.push(path);
        return route.abort();
      }
      if (path === '/talents/summary' && fail) {
        await gate;
        return route.fulfill({ status:503, json:{code:50302,message:'汇总服务暂不可用',request_id:'test',data:null} });
      }
      return route.fulfill({json:{code:0,message:'ok',request_id:'test',data:data[path]}});
    });
    await page.goto('/dashboard');
    await expect(page).toHaveURL('/login');
    await page.getByLabel('系统账号').waitFor();
    if (role === 'hr') await capture(page,info,'login');
    await page.getByLabel('系统账号').fill(role);
    await page.getByLabel('登录密码').fill('synthetic-only');
    await page.getByRole('button',{name:'进入数字化人才平台'}).click();
    await expect(page).toHaveURL('/dashboard');
    if (fail) {
      await expect(page.getByLabel('正在加载工作台')).toBeVisible();
      await capture(page,info,'loading');
      release();
      await expect(page.getByText('汇总服务暂不可用')).toBeVisible();
      await capture(page,info,'error');
      fail = false;
      await page.getByRole('button',{name:'重新尝试'}).click();
    }
    await expect(page.getByRole('heading',{name:heading})).toBeVisible();
    await expect(page.getByText('当前没有待办事项')).toBeVisible();
    const links = page.getByRole('navigation',{name:'主业务导航'}).getByRole('link');
    expect(await links.evaluateAll(nodes => nodes.map(n => n.pathname).sort()))
      .toEqual([...paths.split(' '), 'operations', 'graph'].map(p => '/' + p).sort());
    await expect(page.getByRole('navigation',{name:'常用操作'})).toBeInViewport({ratio:0.99});
    if (role === 'employee') {
      await expect(page.getByText('暂无可展示的记录')).toBeVisible();
    } else {
      // ECharts respects reduced motion. Verify it painted the data series.
      const chart = page.locator('section').filter({
        has: page.getByRole('heading', {name:heading}),
      }).locator('canvas').first();
      await expect(chart).toBeVisible();
      await expect.poll(() => chart.evaluate(canvas => {
        const ctx = canvas.getContext('2d');
        const {width,height} = canvas;
        const pixels = ctx.getImageData(0, 0, width, height).data;
        // Each fixture has a single category with a full-width leading bar.
        for (let y = Math.floor(height * 0.4); y < height * 0.65; y++) {
          let painted = 0;
          for (let x = 0; x < width; x++) {
            if (pixels[(y * width + x) * 4 + 3] === 255) painted++;
          }
          if (painted > width * 0.65) return true;
        }
        return false;
      })).toBe(true);
    }
    await capture(page,info,'dashboard');
    await page.getByRole('button',{name:'打开站内消息中心'}).click();
    await expect(page.getByText('暂无站内消息通知')).toBeVisible();
    await capture(page,info,'notifications');
    if (role !== 'admin') {
      for (const path of ['/admin','/ADMIN','/%61dmin']) {
        await page.goto(path);
        await expect(page.getByText('当前账号角色无权访问该业务模块')).toBeVisible();
      }
    }
    await page.goto('/unknown-route');
    await expect(page).toHaveURL('/dashboard');
    await expect(page.getByRole('heading',{name:heading})).toBeVisible();
    expect(errors).toEqual([]);
  });
}
