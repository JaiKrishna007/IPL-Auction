import { expect, test } from '@playwright/test';

test.describe('Live Vercel Deployment & Custom API Endpoints', () => {
  test('verifies all same-origin /api/* endpoints, solo code hiding, queue UI, sidebar layout, and fixed bid log', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1440, height: 900 });

    const apiResponses = new Map<string, number>();
    const failedApiCalls: string[] = [];
    const pageErrors: string[] = [];

    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('response', (res) => {
      try {
        const url = new URL(res.url());
        if (url.pathname.startsWith('/api/')) {
          apiResponses.set(url.pathname, res.status());
          if (res.status() >= 400) {
            failedApiCalls.push(`${res.status()} ${url.pathname}`);
          }
        }
      } catch {
        // ignore invalid URLs
      }
    });

    await page.goto('/', { waitUntil: 'networkidle' });

    // Light / Dark theme toggle switches data-theme cleanly
    await expect(page.getByTestId('btn-toggle-theme')).toBeVisible();
    await page.getByTestId('btn-toggle-theme').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await page.getByTestId('btn-toggle-theme').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    // Confirm reference endpoints all returned 200 through same-origin Vercel proxy
    for (const ep of ['/api/health', '/api/teams', '/api/players', '/api/sets', '/api/rules']) {
      await expect.poll(() => apiResponses.get(ep), { timeout: 15_000 }).toBe(200);
    }

    // All 10 official IPL logos loaded cleanly
    const logoImgs = page.locator('img.team-logo-img');
    await expect.poll(() => logoImgs.count(), { timeout: 15_000 }).toBe(10);
    const brokenLogos = await logoImgs.evaluateAll((imgs) =>
      imgs.filter((img) => !(img instanceof HTMLImageElement) || img.naturalWidth === 0).length,
    );
    expect(brokenLogos, 'Expected all 10 official logos to load cleanly').toBe(0);

    // Confirm /api/team-logo/* ran through Vercel origin
    const logoProxyOk = [...apiResponses.entries()].filter(
      ([p, s]) => p.startsWith('/api/team-logo/') && s === 200,
    ).length;
    expect(logoProxyOk).toBe(10);

    // Start Solo Quick auction -> room code must be hidden
    await page.getByTestId('mode-solo').click();
    await page.getByTestId('preset-quick').click();
    await page.getByTestId('input-name').fill('PlaywrightQA');
    await page.getByTestId('btn-create-room').click();

    await expect(page.getByTestId('team-card-CSK')).toBeVisible();
    await expect(page.getByTestId('lobby-room-code')).toBeHidden();
    await expect(page).toHaveURL(/\/solo\/lobby$/);
    await expect.poll(() => apiResponses.get('/api/teams/CSK'), { timeout: 10_000 }).toBe(200);
    await expect(page.locator('.lobby-heading-row')).toContainText('eligible 2026 players for retentions');

    // Start -> Retentions screen uses GET /api/teams/CSK/retentions & syncs /solo/retentions
    await page.getByTestId('btn-start-auction').click();
    await expect(page.getByTestId('btn-lock-retentions')).toBeVisible();
    await expect(page).toHaveURL(/\/solo\/retentions$/);
    await expect
      .poll(() => apiResponses.get('/api/teams/CSK/retentions'), { timeout: 10_000 })
      .toBe(200);
    await expect(page.locator('.retention-content')).toContainText('Sanju Samson');

    // Lock 0 retentions -> enter Live Auction Arena & sync /solo/auction
    await page.getByTestId('btn-lock-retentions').click();
    await expect(page.getByTestId('current-bid')).toBeVisible({ timeout: 15_000 });
    await expect(page).toHaveURL(/\/solo\/auction$/);

    // Dedicated GET /api/players/:playerId called for podium player
    await expect
      .poll(
        () =>
          [...apiResponses.entries()].some(
            ([p, s]) => p.startsWith('/api/players/') && p !== '/api/players/' && s === 200,
          ),
        { timeout: 10_000 },
      )
      .toBe(true);

    // Up next sits directly above War room in the right sidebar
    const upNextBox = await page.locator('.up-next-section').boundingBox();
    const warRoomBox = await page.locator('.war-room-rail').boundingBox();
    expect(upNextBox).not.toBeNull();
    expect(warRoomBox).not.toBeNull();
    expect(upNextBox!.y).toBeLessThan(warRoomBox!.y);
    expect(Math.abs(upNextBox!.x - warRoomBox!.x)).toBeLessThan(10);

    // Bid log has fixed 220px height at 0 or more entries
    const bidLogHeight = await page
      .locator('.bid-log-list')
      .evaluate((el) => Math.round(el.getBoundingClientRect().height));
    expect(bidLogHeight).toBe(220);

    // Upcoming drawer opens with dark search input & working By set tab
    await page.getByTestId('btn-open-upcoming').click();
    await expect(page.getByTestId('upcoming-drawer')).toBeVisible();
    const searchBg = await page
      .getByTestId('input-upcoming-search')
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(searchBg).not.toBe('rgb(255, 255, 255)');
    await page.getByTestId('tab-upcoming-sets').click();
    await expect(page.locator('.upcoming-set-tab').first()).toBeVisible();
    await page.getByTestId('btn-close-upcoming').click();
    await expect(page.getByTestId('upcoming-drawer')).toBeHidden();

    // Place a bid and verify skip advances queue cleanly
    const beforeSkipText = await page.locator('.topbar-meta').first().innerText();
    await page.getByTestId('btn-place-bid').click();
    await page.getByTestId('btn-skip').click();
    await expect.poll(() => page.locator('.topbar-meta').first().innerText()).not.toBe(beforeSkipText);

    console.log('VERIFIED_SOLO_API_ENDPOINTS:', JSON.stringify(Object.fromEntries(apiResponses)));
    expect(failedApiCalls, `Failed API calls: ${failedApiCalls.join(', ')}`).toEqual([]);
    expect(pageErrors, `Page errors: ${pageErrors.join(' | ')}`).toEqual([]);
  });

  test('verifies live Friends room lookup (/api/rooms/:code), auto free team pick, 0 bots default, live sync, and full-screen blackout SOLD card', async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const hostContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const friendContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const hostPage = await hostContext.newPage();
    const friendPage = await friendContext.newPage();

    const roomLookupStatuses: number[] = [];
    friendPage.on('response', (res) => {
      try {
        const url = new URL(res.url());
        if (url.pathname.startsWith('/api/rooms/')) {
          roomLookupStatuses.push(res.status());
        }
      } catch {
        // ignore
      }
    });

    try {
      await hostPage.goto('/', { waitUntil: 'networkidle' });
      await hostPage.getByTestId('mode-friends').click();
      await hostPage.getByTestId('preset-quick').click();
      await hostPage.getByTestId('input-name').fill('HostQA');
      await hostPage.getByTestId('btn-create-room').click();

      await expect(hostPage.getByTestId('lobby-room-code')).toBeVisible();
      await expect(hostPage.getByTestId('toggle-fill-bots')).toHaveAttribute('aria-checked', 'false');
      const roomCode = (await hostPage.getByTestId('lobby-room-code').innerText()).trim();
      await expect(hostPage).toHaveURL(new RegExp(`/room/${roomCode}/lobby$`));

      // Friend opens /room/:code directly on page load -> auto-selects Join, fills code, checks /api/rooms/:code
      await friendPage.goto(`/room/${roomCode}`, { waitUntil: 'networkidle' });
      await expect(friendPage.getByTestId('input-room-code')).toHaveValue(roomCode);
      await friendPage.getByTestId('input-name').fill('FriendQA');
      await expect(friendPage.getByTestId('room-check-status')).toContainText('Room ready', {
        timeout: 10_000,
      });
      expect(roomLookupStatuses).toContain(200);

      await friendPage.getByTestId('btn-join-room').click();
      await expect(friendPage.getByTestId('lobby-room-code')).toHaveText(roomCode);
      await expect(friendPage).toHaveURL(new RegExp(`/room/${roomCode}/lobby$`));
      await friendPage.getByTestId('team-card-RCB').click();
      await expect(friendPage.getByTestId('team-card-RCB')).toContainText('FriendQA');

      // Disable retentions and start with strictly 2 teams (0 bots)
      await hostPage.getByTestId('toggle-retentions').click();
      await hostPage.getByTestId('btn-start-auction').click();

      await expect(hostPage.locator('[data-testid^="team-rail-item-"]')).toHaveCount(2);
      await expect(friendPage.locator('[data-testid^="team-rail-item-"]')).toHaveCount(2);
      await expect(hostPage).toHaveURL(new RegExp(`/room/${roomCode}/auction$`));
      await expect(friendPage).toHaveURL(new RegExp(`/room/${roomCode}/auction$`));

      // Live bidding sync
      await hostPage.getByTestId('btn-place-bid').click();
      await expect(friendPage.locator('.bid-log-row')).toHaveCount(1, { timeout: 10_000 });
      await friendPage.getByTestId('btn-place-bid').click();
      await expect(hostPage.locator('.bid-log-row')).toHaveCount(2, { timeout: 10_000 });

      // Host passes -> accelerated gavel -> full-screen blackout SOLD card appears!
      await hostPage.getByTestId('btn-pass').click();
      const ceremony = hostPage.getByTestId('hammer-ceremony');
      await expect(ceremony).toBeVisible({ timeout: 12_000 });
      const overlayStyle = await ceremony.evaluate((el) => {
        const s = getComputedStyle(el);
        return { position: s.position, zIndex: s.zIndex };
      });
      expect(overlayStyle.position).toBe('fixed');
      expect(Number(overlayStyle.zIndex)).toBeGreaterThanOrEqual(1000);
      await expect(hostPage.locator('.sold-card')).toBeVisible();
      await expect(hostPage.locator('.sold-card-stamp')).toBeVisible();

      console.log(`VERIFIED_FRIENDS_ROOM_${roomCode}_LOOKUPS:`, JSON.stringify(roomLookupStatuses));
    } finally {
      await hostContext.close();
      await friendContext.close();
    }
  });
});
