// 仅对演示环境运行。模拟一个模块失败，其余请求使用真实 API。
const { chromium } = require('playwright');
const assert = require('node:assert/strict');

(async () => {
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined });
  try {
    const page = await browser.newPage({ baseURL: 'http://127.0.0.1:3000' });
    page.setDefaultTimeout(12000);
    const requests = [];
    await page.route('**/api/dashboard/overview*', async route => {
      const section = new URL(route.request().url()).searchParams.get('section');
      requests.push(section);
      if (section) return route.continue();
      const response = await route.fetch();
      const json = await response.json();
      json.data.approvals = { status: '加载失败' };
      await route.fulfill({ response, json });
    });
    // 等待真实登录响应，防止仅凭旧会话的页面元素误判登录成功。
    async function login(role) {
      console.log('正在验证登录', role);
      await page.goto('/login');
      const account = page.getByRole('button', { name: role, exact: true });
      await account.click();
      await page.locator('.demo-accounts button[aria-pressed="true"]').filter({ hasText: role }).waitFor();
      const [response] = await Promise.all([
        page.waitForResponse(r => r.url().endsWith('/api/auth/login') && r.request().method() === 'POST'),
        page.locator('button[type=submit]').click(),
      ]);
      assert.ok(response.ok(), role + '登录失败');
      assert.equal((await response.json()).data.user.username, role === '主管' ? 'manager' : 'admin');
    }
    await login('主管');
    const retry = page.getByRole('button', { name: '重试审批' });
    await retry.waitFor();
    await page.locator('.donut').waitFor();
    const recovered = page.waitForResponse(r => r.url().endsWith('overview?section=approvals'));
    await retry.click();
    const pending = (await (await recovered).json()).data.approvals.pending;
    assert.equal(typeof pending, 'number');
    // 标签在故障时也存在，必须看到真实返回的待审批数量才算恢复。
    await page.locator('.metric-card[href="/approvals"] .metric-value')
      .filter({ hasText: new RegExp('^' + pending + '$') }).waitFor();
    await retry.waitFor({ state: 'hidden' });
    assert.deepEqual(requests, [null, 'approvals']);
    await page.goto('/tasks');
    await page.getByText('任务列表', { exact: true }).first().waitFor();
    // 只在演示站点验证入口合并，浏览器回归不消耗付费模型额度。
    await page.goto('/nl2sql');
    await page.waitForURL('**/agent-chat');
    assert.equal(await page.locator('nav a[href="/nl2sql"]').count(), 0);
    await page.getByRole('button', { name: '新对话', exact: true }).click();
    await page.getByRole('textbox', { name: '输入问题' }).fill('你好');
    await page.keyboard.press('Enter');
    await page.getByRole('log').getByText(/我可以帮你查经营数据/).waitFor();
    assert.doesNotMatch(await page.getByRole('log').innerText(), /Trace|SQL|执行计划/);
    await login('系统管理');
    await page.locator('.toolbar').waitFor();
    await page.goto('/system/health');
    await page.getByText(/待处理失败 \d+/).waitFor();
    const refreshed = page.waitForResponse(r => r.url().endsWith('/api/system/delivery'));
    await page.getByRole('button', { name: '刷新投递状态' }).click();
    assert.ok((await refreshed).ok());
    console.log('登录、局部恢复、销售任务和管理员投递状态验证通过');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
