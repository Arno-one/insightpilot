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
    await page.goto('/login');
    await page.locator('button[type=submit]').click();
    const retry = page.getByRole('button', { name: '重试审批' });
    await retry.waitFor();
    await page.locator('.donut').waitFor();
    const recovered = page.waitForResponse(r => r.url().endsWith('overview?section=approvals'));
    await retry.click();
    assert.equal(typeof (await (await recovered).json()).data.approvals.pending, 'number');
    await page.getByText('待审批', { exact: true }).first().waitFor();
    assert.deepEqual(requests, [null, 'approvals']);
    await page.goto('/tasks');
    await page.getByText('任务列表', { exact: true }).first().waitFor();
    await page.goto('/login');
    await page.getByRole('button', { name: '系统管理' }).click();
    await page.locator('button[type=submit]').click();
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
