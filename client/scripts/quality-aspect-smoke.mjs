// Uses isolated browser fixtures and never connects to the hotel's database.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { chromium } from 'playwright';

const base = 'http://127.0.0.1:5197';
const output = process.env.QUALITY_ASPECT_SCREENSHOTS ?? '/tmp/quality-aspect-workspace';
const departments = [
  { id: 'housekeeping', name: 'Buồng phòng', code: 'HOUSEKEEPING', active: true },
  { id: 'frontdesk', name: 'Lễ tân / Dịch vụ', code: 'FRONT_DESK', active: true },
];
const rows = [
  { code: 'ROOM_AMENITIES#DESIGN&FEATURES', label: 'Thiết kế – Tiện nghi phòng', neg: 10 },
  { code: 'SERVICE#GENERAL', label: 'Chung – Dịch vụ', neg: 9 },
  { code: 'ROOMS#CLEANLINESS', label: 'Vệ sinh – Phòng', neg: 5 },
  { code: 'ROOMS#COMFORT', label: 'Thoải mái – Phòng', neg: 0 },
].map((row, i) => ({
  ...row,
  departmentId: departments[i === 1 ? 1 : 0].id,
  departmentName: departments[i === 1 ? 1 : 0].name,
  critical: false,
  pos: 3,
  neu: 1,
  score: (3 - row.neg) / (4 + row.neg),
  openTickets: row.neg ? 2 : 0,
  inProgressTickets: 0,
  overdueTickets: row.neg ? 1 : 0,
}));
const reviewRows = (code) =>
  Array.from({ length: 4 }, (_, i) => ({
    review: {
      id: `review-${i}`,
      source: 'MANUAL',
      text:
        i % 2
          ? 'Sau khi tắm, nước đọng trên sàn khá lâu. Mong khách sạn kiểm tra và khắc phục để khách sau sử dụng thuận tiện hơn.'
          : 'Bồn thoát nước chậm, cửa nhà tắm không khép kín và sàn thường xuyên bị đọng nước.',
      roomNo: String(301 + i),
      rating: 3,
      status: 'ANALYZED',
      createdAt: '2026-12-11T02:30:00Z',
    },
    aspects: [{ code, sentiment: 'NEGATIVE', confidence: 0.93, correctedSentiment: null }],
    ticketStatuses: [],
  }));
const pageOf = (content, size = 15) => ({
  content,
  size,
  page: 0,
  totalElements: content.length,
  totalPages: 1,
  first: true,
  last: true,
});
let handlingTicket = {
  id: 'ticket-1',
  code: 'QM-800',
  title: 'Kiểm tra thoát nước nhà tắm tầng 3',
  status: 'OPEN',
  severity: 'HIGH',
  departmentId: 'housekeeping',
  aspectCode: rows[0].code,
  assigneeId: null,
  contactNote: null,
  rootCause: null,
  verificationNote: null,
  actionTaken: null,
  dismissalReason: null,
  resolvedAt: null,
  createdAt: '2026-11-01T00:00:00Z',
  slaDueAt: '2026-11-03T00:00:00Z',
  version: 0,
};
let browser;
const server = spawn(
  process.execPath,
  [
    'node_modules/vite/bin/vite.js',
    'preview',
    '--host',
    '127.0.0.1',
    '--port',
    '5197',
    '--strictPort',
  ],
  { cwd: fileURLToPath(new URL('..', import.meta.url)), stdio: 'ignore' },
);
try {
  let ready = false;
  for (let i = 0; i < 60 && !ready; i++) {
    try {
      ready = (await fetch(base)).ok;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  assert(ready, 'Build the frontend and free port 5197');
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1080 },
    locale: 'vi-VN',
  });
  await context.addInitScript(() => {
    localStorage.setItem('access_token', 'isolated-browser-fixture');
    localStorage.setItem('user_roles', '["MANAGER"]');
    localStorage.setItem('expires_at', String(Date.now() + 3_600_000));
    localStorage.setItem(
      'user_profile',
      JSON.stringify({
        id: 'fixture-manager',
        fullName: 'Quản lý Hanbay',
        email: 'fixture@example.test',
        phone: null,
      }),
    );
  });
  await context.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace('/api/v1', '');
    let data = [];
    if (path === '/quality/me')
      data = { userId: 'fixture-manager', role: 'QM_MANAGER', departmentId: null };
    else if (path === '/quality/departments') data = departments;
    else if (path === '/quality/aspects/summary') data = rows;
    else if (path === '/quality/aspects/catalog')
      data = rows.map((row) => ({ ...row, active: true }));
    else if (path.startsWith('/quality/aspects/')) {
      const aspect = rows.find(
        (row) => row.code === decodeURIComponent(path.slice('/quality/aspects/'.length)),
      );
      data = {
        aspect: { ...aspect, active: true },
        trend: [],
        reviews: [],
        rooms: [],
        tickets: [],
        impact: [],
      };
    } else if (path === '/quality/reviews')
      data = pageOf(reviewRows(url.searchParams.get('aspect')));
    else if (path === '/quality/tickets/ticket-1') {
      if (route.request().method() === 'PATCH') {
        handlingTicket = {
          ...handlingTicket,
          ...route.request().postDataJSON(),
          version: handlingTicket.version + 1,
          ...(route.request().postDataJSON().status === 'IN_PROGRESS'
            ? { actionTaken: null, resolvedAt: null }
            : {}),
        };
        data = handlingTicket;
      } else
        data = {
          ticket: handlingTicket,
          review: null,
          relatedReviews: reviewRows(rows[0].code).map((row) => row.review),
          events: [],
          allowedStatuses:
            handlingTicket.status === 'OPEN'
              ? ['IN_PROGRESS']
              : handlingTicket.status === 'IN_PROGRESS'
                ? ['RESOLVED']
                : ['IN_PROGRESS'],
          staffNames: {},
          departmentName: 'Buồng phòng',
          suggestedDepartment: null,
          reviewAspect: null,
          canDismiss: false,
        };
    } else if (path === '/quality/tickets')
      data = pageOf(
        [
          {
            id: 'ticket-1',
            code: 'QM-800',
            title: 'Kiểm tra thoát nước nhà tắm tầng 3',
            status: 'IN_PROGRESS',
            severity: 'HIGH',
            contactNote: 'Trưởng ca buồng phòng',
            createdAt: '2026-11-01T00:00:00Z',
            slaDueAt: '2026-11-03T00:00:00Z',
          },
        ],
        10,
      );
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data, message: 'OK' }),
    });
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.setDefaultTimeout(10_000);
  await page.goto(`${base}/quality/aspects?from=2026-11-18&to=2026-12-17`);
  await page.getByRole('heading', { name: rows[0].label }).waitFor();
  const cards = await page.locator('.qm-aspect-option').evaluateAll((nodes) =>
    nodes.map((node) => {
      const bounds = node.getBoundingClientRect();
      return {
        width: bounds.width,
        height: bounds.height,
        countRight: node.querySelector('.qm-aspect-option-heading > span').getBoundingClientRect()
          .right,
        overdueRight: node.querySelector('.qm-aspect-overdue').getBoundingClientRect().right,
      };
    }),
  );
  for (const card of cards) {
    for (const field of ['width', 'height', 'countRight', 'overdueRight']) {
      assert(Math.abs(card[field] - cards[0][field]) < 1, `Aspect cards must align: ${field}`);
    }
  }
  await page.getByRole('checkbox', { name: 'Chọn phản ánh phòng 301' }).check();
  await page.getByRole('checkbox', { name: 'Chọn phản ánh phòng 302' }).check();
  await mkdir(output, { recursive: true });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: join(output, 'desktop.png'), fullPage: true });
  await page.getByRole('button', { name: 'Tạo ticket chung' }).click();
  const dialog = page.getByRole('dialog', { name: 'Tạo ticket cho vấn đề cần xử lý' });
  await dialog.getByText('Đã chọn 2/50', { exact: false }).waitFor();
  const allReviews = dialog.getByRole('checkbox', { name: 'Chọn tất cả phản ánh' });
  await allReviews.click();
  await dialog.getByText('Đã chọn 4/50', { exact: false }).waitFor();
  assert(await allReviews.isChecked());
  await dialog.getByRole('button', { name: 'Bỏ chọn tất cả' }).click();
  await dialog.getByText('Đã chọn 0/50', { exact: false }).waitFor();
  await allReviews.click();
  await dialog.getByText('Đã chọn 4/50', { exact: false }).waitFor();
  assert(await allReviews.isChecked());
  assert.equal(await dialog.getByLabel('Đầu mối liên hệ (tùy chọn)').count(), 0);
  assert.equal(await dialog.getByText(/^Bộ phận phụ trách:/).count(), 0);
  await dialog
    .getByRole('button', { name: 'Kiểm tra tình trạng thoát nước nhà tắm', exact: true })
    .click();
  assert.equal(
    await dialog.getByLabel('Vấn đề cần xử lý').inputValue(),
    'Kiểm tra tình trạng thoát nước nhà tắm',
  );
  await dialog.getByLabel('Vấn đề cần xử lý').fill('Kiểm tra thoát nước nhà tắm tầng 3');
  await dialog.evaluate(async (node) => {
    await Promise.allSettled(
      node.getAnimations({ subtree: true }).map((animation) => animation.finished),
    );
  });
  await page.screenshot({ path: join(output, 'create-ticket.png') });
  await dialog.getByRole('button', { name: 'Hủy', exact: true }).click();
  await page.getByRole('tab', { name: /Ticket cần xử lý/ }).click();
  await page.getByRole('link', { name: 'Kiểm tra thoát nước nhà tắm tầng 3' }).waitFor();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: join(output, 'tickets.png'), fullPage: true });
  await page.getByRole('link', { name: 'Kiểm tra thoát nước nhà tắm tầng 3' }).click();
  await page.getByRole('heading', { name: 'Xử lý ticket' }).waitFor();
  const related = page.getByRole('region', { name: 'Review liên quan' });
  await related.locator('.ant-pagination-next').click();
  await related.getByText('Phòng 302', { exact: true }).waitFor();
  assert.equal(await page.getByLabel('Đầu mối liên hệ (tùy chọn)').count(), 0);
  assert.equal(await page.getByLabel('Nguyên nhân gốc (tùy chọn)').count(), 0);
  assert.equal(await page.getByLabel('Xác nhận kết quả kiểm tra').count(), 0);
  await page.getByRole('combobox', { name: 'Trạng thái xử lý' }).click();
  await page.getByTitle('Đang xử lý', { exact: true }).click();
  await page.getByRole('button', { name: 'Lưu xử lý' }).click();
  await page.getByText('Đã lưu xử lý ticket.', { exact: true }).waitFor();
  await page.getByRole('combobox', { name: 'Trạng thái xử lý' }).click();
  await page.getByTitle('Đã xử lý', { exact: true }).click();
  await page.getByRole('button', { name: 'Lưu xử lý' }).click();
  await page.getByText('Nhập kết quả xử lý trước khi hoàn tất ticket.', { exact: true }).waitFor();
  await page.getByLabel('Kết quả xử lý').fill('Đã thông tắc và kiểm tra, nước thoát bình thường.');
  await page.getByRole('button', { name: 'Lưu xử lý' }).click();
  await page
    .getByText('Đã hoàn tất khắc phục — tiếp tục theo dõi phản hồi.', { exact: true })
    .waitFor();
  assert.equal(await page.getByRole('combobox', { name: 'Trạng thái xử lý' }).count(), 0);
  assert.equal(await page.getByRole('button', { name: 'Lưu xử lý' }).count(), 0);
  await page.screenshot({ path: join(output, 'ticket-handling.png') });
  await page.getByRole('button', { name: 'Mở lại xử lý' }).click();
  await page.getByRole('button', { name: 'Lưu xử lý' }).waitFor();

  await page.getByRole('link', { name: 'Quản lý khía cạnh' }).click();

  await page.getByRole('tab', { name: /Phản ánh \(/ }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth + 1);
  await page.screenshot({ path: join(output, 'mobile.png'), fullPage: true });
  assert.deepEqual(errors, []);
  console.log(
    `PASS: aspect ranking, grouped selection, existing tickets, desktop and mobile. Screenshots: ${output}`,
  );
} finally {
  await browser?.close();
  server.kill();
}
