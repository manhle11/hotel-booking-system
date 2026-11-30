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
  const inboxUrl = page.url();
  await detail.getByRole('link', { name: /QM-\d/ }).first().click();
  await page.getByRole('heading', { name: 'Xử lý ticket' }).waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForFunction(
    () => document.documentElement.scrollWidth <= window.innerWidth + 1,
    undefined,
    { timeout: 3_000 },
  );
  const selectStatus = async (status) => {
    await page.getByRole('combobox', { name: 'Trạng thái xử lý' }).click();
    await page.getByTitle(status, { exact: true }).click();
  };
  const save = page.getByRole('button', { name: 'Lưu xử lý' });
  await selectStatus('Đang xử lý');
  await save.click();
  await page.getByText('Đang mở → Đang xử lý', { exact: true }).waitFor();
  await selectStatus('Đã xử lý');
  await save.click();
  await page.getByText('Nhập nguyên nhân gốc để xử lý ticket.').waitFor();
  await page.getByLabel('Nguyên nhân gốc').fill('Sàn chưa được kiểm tra');
  await page.getByLabel('Biện pháp khắc phục').fill('Đã vệ sinh lại');
  await save.press('Enter');
  await page.getByText('Đang xử lý → Đã xử lý', { exact: true }).waitFor();
  await page.getByLabel('Bình luận').fill('Đã kiểm tra lại phòng.');
  await page.getByRole('button', { name: 'Gửi bình luận' }).click();
  await page.getByText('Đã kiểm tra lại phòng.', { exact: true }).waitFor();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(inboxUrl);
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

  phase = 'quality workspace navigation';
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${frontend}/quality/tickets`);
  await page.getByRole('heading', { name: 'Ticket chất lượng' }).waitFor();
  await page.getByText('Bảng', { exact: true }).click();
  await page.getByRole('table', { name: 'Bảng ticket' }).waitFor();
  await page.goto(`${frontend}/quality/aspects/ROOMS%23CLEANLINESS`);
  await page.getByRole('heading', { name: 'Phân bố cảm xúc' }).waitFor();
  await page.goto(`${frontend}/quality/rooms`);
  await page.getByRole('heading', { name: 'Chất lượng theo phòng' }).waitFor();
  await page
    .getByRole('navigation', { name: 'Quản lý chất lượng' })
    .getByRole('link', { name: 'Báo cáo', exact: true })
    .click();
  await page.getByRole('heading', { name: 'Bản xem trước · Tuần' }).waitFor();
  await page.getByText('Theo tháng', { exact: true }).click();
  await page.getByRole('heading', { name: 'Bản xem trước · Tháng' }).waitFor();
  const [report] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Tải Excel' }).click(),
  ]);
  assert.match(report.suggestedFilename(), /\.xlsx$/);
  await page.goto(`${frontend}/quality/settings`);
  await page.getByRole('heading', { name: 'Cài đặt chất lượng' }).waitFor();
  await page.getByRole('switch', { name: 'Bật gửi email ticket' }).waitFor();
  await page.getByRole('button', { name: 'Thêm luật', exact: true }).click();
  const rule = page.getByRole('dialog', { name: 'Thêm luật cảnh báo' });
  await rule.getByLabel('Mã luật').fill('E2E_FREQUENCY');
  await rule.getByLabel('Tên luật').fill('Xem thử luật cảnh báo');
  await rule.getByRole('button', { name: 'Xem số lần khớp' }).click();
  await rule.getByText(/\d+ lần khớp trong 30 ngày qua/).waitFor();

  phase = 'public survey';
  const guest = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await routeApi(guest);
  const survey = await guest.newPage();
  await survey.goto(`${frontend}/s/#${fixture.survey}`);
  await survey.getByRole('combobox', { name: 'Ngôn ngữ' }).click();
  await survey.getByTitle('English', { exact: true }).click();
  await survey.getByRole('button', { name: 'Cleanliness' }).click();
  await survey.getByPlaceholder('Tell us about Cleanliness…').waitFor();
  await survey.getByRole('combobox', { name: 'Language' }).click();
  await survey.getByTitle('Tiếng Việt', { exact: true }).click();
  await survey.getByRole('button', { name: 'Vệ sinh' }).click();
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
