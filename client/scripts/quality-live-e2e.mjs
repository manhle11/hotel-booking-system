import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { chromium } from 'playwright';

let input = '';
for await (const chunk of process.stdin) input += chunk;
assert(input, 'Run via QualityBrowserIntegrationTest');
const fixture = JSON.parse(input);
input = '';
const frontend = 'http://127.0.0.1:5184';
const server = spawn(
  process.execPath,
  [
    'node_modules/vite/bin/vite.js',
    'preview',
    '--host',
    '127.0.0.1',
    '--port',
    '5184',
    '--strictPort',
  ],
  { cwd: fileURLToPath(new URL('..', import.meta.url)), stdio: 'ignore' },
);
let browser;
let phase = 'startup';

async function routeApi(context) {
  await context.route('**/api/v1/**', async (route) => {
    const original = new URL(route.request().url());
    const response = await route.fetch({
      url: `${fixture.backend}${original.pathname}${original.search}`,
    });
    await route.fulfill({ response });
  });
}

try {
  let ready = false;
  for (let attempt = 0; attempt < 80 && !ready; attempt++) {
    try {
      ready = (await fetch(frontend)).ok;
    } catch {
      if (server.exitCode !== null) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  assert(ready, 'Build the frontend and free port 5184');
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  });
  const staff = await browser.newContext({
    viewport: { width: 1440, height: 1080 },
    locale: 'vi-VN',
  });
  await routeApi(staff);
  await staff.addInitScript(
    ({ token, user }) => {
      localStorage.setItem('access_token', token);
      localStorage.setItem('user_roles', '["MANAGER"]');
      localStorage.setItem('expires_at', String(Date.now() + 3_600_000));
      localStorage.setItem('user_profile', JSON.stringify(user));
    },
    { token: fixture.token, user: fixture.user },
  );
  const page = await staff.newPage();
  page.setDefaultTimeout(12_000);
  const period = `from=${fixture.from}&to=${fixture.to}`;
  phase = 'dashboard';
  await page.goto(`${frontend}/quality?${period}`);
  await page.getByRole('heading', { name: 'Tổng quan chất lượng' }).waitFor();
  await page.getByRole('heading', { name: 'Điểm theo tuần' }).waitFor();
  await page.getByRole('heading', { name: 'Cảnh báo mới nhất' }).waitFor();
  assert(await page.getByRole('menuitem', { name: 'Chất lượng' }).isVisible());
  assert(await page.getByRole('region', { name: 'Cuộn bản đồ nhiệt điểm chất lượng' }).isVisible());
  if (fixture.screenshots) {
    await mkdir(fixture.screenshots, { recursive: true });
    await page.screenshot({
      path: join(fixture.screenshots, 'tong-quan.png'),
      fullPage: true,
      animations: 'disabled',
    });
  }
  await page
    .getByRole('button', { name: /tuần.*điểm/ })
    .first()
    .press('Enter');
  await page.getByRole('link', { name: /Xem review trong tuần/ }).waitFor();
  await page.keyboard.press('Escape');
  await page
    .getByRole('navigation', { name: 'Quản lý chất lượng' })
    .getByRole('link', { name: 'Hộp thư review' })
    .click();
  phase = 'inbox';
  await page.getByRole('heading', { name: 'Hộp thư review' }).waitFor();
  await page.getByRole('region', { name: 'Danh sách review' }).waitFor();
  assert(page.url().includes(period));
  if (fixture.screenshots) {
    await page.screenshot({
      path: join(fixture.screenshots, 'hop-thu-review.png'),
      animations: 'disabled',
    });
  }
  phase = 'create and analyze';
  await page.getByRole('button', { name: 'Nhập review' }).click();
  await page
    .getByLabel('Nội dung', { exact: true })
    .fill('Phòng còn bụi dưới giường. Kiểm thử chất lượng.');
  const [saved] = await Promise.all([
    page.waitForResponse(
      (value) =>
        new URL(value.url()).pathname === '/api/v1/quality/reviews' &&
        value.request().method() === 'POST',
    ),
    page.getByRole('button', { name: 'Lưu review' }).click(),
  ]);
  assert.equal(saved.status(), 200, 'Manual review is saved');
  const detail = page.getByRole('dialog', { name: 'Chi tiết review' });
  await detail.waitFor();
  await detail.getByText('Đã phân tích', { exact: true }).waitFor();
  await detail.getByText(/Cần xác nhận/).waitFor();
  await detail.getByText(/QM-\d/).waitFor();
  if (fixture.screenshots) {
    await page.screenshot({
      path: join(fixture.screenshots, 'chi-tiet-review.png'),
      animations: 'disabled',
    });
  }
  phase = 'save reply and correction';
  await detail.getByLabel('Nội dung bản nháp phản hồi').fill('Cảm ơn bạn đã góp ý.');
  const [savedReply] = await Promise.all([
    page.waitForResponse(
      (value) => value.url().endsWith('/reply-draft') && value.request().method() === 'PUT',
    ),
    detail.getByRole('button', { name: 'Lưu bản nháp' }).click(),
  ]);
  assert.equal(savedReply.status(), 200);
  await detail.getByText(/Đã lưu lúc/).waitFor();
  await detail.getByRole('button', { name: /Sửa nhãn/ }).click();
  const correction = page.getByRole('dialog', { name: /Sửa nhãn/ });
  await correction.getByRole('combobox', { name: 'Nhãn cảm xúc' }).click();
  await page.getByTitle('Trung tính', { exact: true }).click();
  await correction.getByRole('button', { name: 'Lưu nhãn' }).click();
  await detail.getByText(/Đã sửa nhãn/).waitFor();

  phase = 'resolve generated ticket';
  const reviewId = new URL(page.url()).searchParams.get('review');
  assert(reviewId);
  const api = `${fixture.backend}/api/v1/quality`;
  const headers = { Authorization: `Bearer ${fixture.token}` };
  const reviewResponse = await staff.request.get(`${api}/reviews/${reviewId}`, { headers });
  assert.equal(reviewResponse.status(), 200);
  let [ticket] = (await reviewResponse.json()).data.tickets;
  assert(ticket);
  for (const fields of [
    { status: 'IN_PROGRESS' },
    { status: 'RESOLVED', rootCause: 'Sàn chưa được kiểm tra', actionTaken: 'Đã vệ sinh lại' },
  ]) {
    const updated = await staff.request.patch(`${api}/tickets/${ticket.id}`, {
      headers,
      data: { ...fields, version: ticket.version },
    });
    assert.equal(updated.status(), 200);
    ticket = (await updated.json()).data;
  }
  await page.reload();
  await detail.getByText('Đã xử lý', { exact: true }).waitFor();

  phase = 'create a manual ticket from the review';
  await detail.getByRole('button', { name: 'Tạo ticket', exact: true }).click();
  const ticketDialog = page.getByRole('dialog', { name: 'Tạo ticket cho review' });
  await ticketDialog.getByLabel('Tiêu đề').fill('Kiểm tra lại phòng');
  await ticketDialog.getByLabel('Bộ phận').click();
  await page.getByTitle('Buồng phòng', { exact: true }).click();
  await ticketDialog.getByRole('button', { name: 'Tạo ticket', exact: true }).click();
  await detail.getByText(/Kiểm tra lại phòng/).waitFor();

  phase = 'mobile review';
  await page.setViewportSize({ width: 390, height: 844 });
  assert(await detail.getByRole('button', { name: 'Tạo ticket' }).isVisible());
  await page.waitForFunction(
    () => document.documentElement.scrollWidth <= window.innerWidth + 1,
    undefined,
    { timeout: 3_000 },
  );
  if (fixture.screenshots) {
    await page.screenshot({
      path: join(fixture.screenshots, 'chi-tiet-review-mobile.png'),
      animations: 'disabled',
    });
  }

  phase = 'public survey';
  const guest = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await routeApi(guest);
  const survey = await guest.newPage();
  await survey.goto(`${frontend}/s/#${fixture.survey}`);
  await survey.getByRole('radio', { name: '5 sao' }).check();
  await survey.getByLabel('Nhận xét').fill('Phòng sạch và nhân viên thân thiện.');
  await survey.getByRole('button', { name: 'Gửi đánh giá' }).click();
  await survey.getByText('Cảm ơn bạn đã gửi đánh giá!').waitFor();
  await survey.reload();
  await survey.getByText('Liên kết đã hết hạn hoặc đã được sử dụng.').waitFor();
  console.log(`Quality E2E passed with ${fixture.seeded} seed reviews.`);
} catch (error) {
  const safe = String(error?.message ?? error)
    .replaceAll(fixture.token, '[REDACTED]')
    .replaceAll(fixture.survey, '[REDACTED]');
  console.error(`Quality E2E [${phase}]: ${safe}`);
  process.exitCode = 1;
} finally {
  await browser?.close();
  server.kill();
}
