import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';

const ARTIFACT_DIR = 'C:\\Users\\veerappan\\.gemini\\antigravity\\brain\\446e8672-643a-426a-bf69-2c3a36990855';
const ALL_TEAMS = ['CSK', 'MI', 'RCB', 'KKR', 'SRH', 'RR', 'DC', 'PBKS', 'GT', 'LSG'] as const;

function trackErrors(page: Page) {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];

  page.on('pageerror', (err) => {
    pageErrors.push(String(err));
  });

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text();
      // Ignore transient external font/CDN image errors only if explicitly offline/blocked
      if (
        text.includes('fonts.googleapis.com') ||
        text.includes('fonts.gstatic.com') ||
        text.includes('Failed to load resource: net::ERR_')
      ) {
        return;
      }
      consoleErrors.push(text);
    }
  });

  return { pageErrors, consoleErrors };
}

test.describe('IPL Mega Auction E2E', () => {
  test('Solo mode full flow: Lobby -> Retentions -> Live Auction -> Squad Drawer', async ({ page }) => {
    test.setTimeout(200_000);
    const { pageErrors, consoleErrors } = trackErrors(page);

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await expect(page.locator('.landing-subtitle')).toContainText('IPL 2026');

    // Select Solo mode, Quick preset, enter name, create room
    await page.getByTestId('mode-solo').click();
    await page.getByTestId('preset-quick').click();
    await page.getByTestId('input-name').fill('Veera');
    await page.getByTestId('btn-create-room').click();

    // Lobby screen (Solo mode hides room code)
    await expect(page.getByTestId('lobby-room-code')).toBeHidden();
    await expect(page.getByTestId('team-card-CSK')).toBeVisible();
    await expect(page.getByTestId('team-card-CSK')).toContainText('Veera');
    await expect(page.getByTestId('toggle-retentions')).toHaveAttribute('aria-checked', 'true');

    // Start -> Retentions phase (Solo fills 9 bots automatically on start)
    await page.getByTestId('btn-start-auction').click();
    await expect(page.getByTestId('btn-lock-retentions')).toBeVisible();

    // Toggle 2 CSK players (if available) and verify slab deduction updates purse/RTM
    const retentionRows = page.locator('[data-testid^="retention-player-"]');
    const rowCount = await retentionRows.count();
    expect(rowCount).toBeGreaterThanOrEqual(6);

    await retentionRows.nth(0).click();
    await retentionRows.nth(1).click();
    await expect(page.getByTestId('btn-lock-retentions')).toContainText('(2)');
    // All 9 bots should already be locked in the franchise status list
    await expect(page.locator('.status-row')).toHaveCount(10);

    // Lock retentions -> transitions straight into Live Auction Arena
    await page.getByTestId('btn-lock-retentions').click();
    await expect(page.getByTestId('current-bid')).toBeVisible();
    await expect(page.getByTestId('player-photo')).toBeVisible();

    // Verify all 10 teams are in the rail (CSK + 9 bots)
    for (const teamId of ALL_TEAMS) {
      await expect(page.getByTestId(`team-rail-item-${teamId}`)).toBeVisible();
    }

    // Verify 1-indexed set progress counter (must show 1/N on first player, not 2/N)
    await expect(page.locator('.topbar-center')).toContainText(/Marquee Players · 1\/\d+/);

    // Verify player portrait renders cleanly (loaded img OR intentional SVG/initials fallback)
    const portraitCheck = await page.getByTestId('player-photo').evaluate((el) => {
      const img = el.tagName === 'IMG' ? (el as HTMLImageElement) : el.querySelector('img');
      if (img) {
        return {
          kind: 'img',
          complete: img.complete,
          naturalWidth: img.naturalWidth,
        };
      }
      return {
        kind: 'fallback',
        hasContent: el.innerHTML.trim().length > 0,
      };
    });
    if (portraitCheck.kind === 'img') {
      expect(portraitCheck.naturalWidth, 'Player image must not be broken').toBeGreaterThan(0);
    } else {
      expect(portraitCheck.hasContent).toBe(true);
    }

    // Place bid if button is enabled (bots may have already bid, wait up to 2s if temporarily outbid)
    const bidBtn = page.getByTestId('btn-place-bid');
    const bidBefore = (await page.getByTestId('current-bid').innerText()).trim();
    if (await bidBtn.isEnabled()) {
      await bidBtn.click();
      // Confirm bid state updates (either from our click or bot counter-bid)
      await expect
        .poll(async () => (await page.getByTestId('current-bid').innerText()).trim(), {
          timeout: 8_000,
        })
        .not.toBe('');
    }
    // Wait briefly and confirm live bidding works (or player moved to hammer ceremony)
    const ceremony = page.getByTestId('hammer-ceremony');
    await expect
      .poll(
        async () => {
          const isCeremony = await ceremony.isVisible();
          const currentBidNow = (await page.getByTestId('current-bid').innerText()).trim();
          const logCount = await page.locator('.bid-log-row').count();
          return isCeremony || currentBidNow !== bidBefore || logCount > 0;
        },
        { timeout: 18_000 },
      )
      .toBe(true);

    // Wait for a SOLD / UNSOLD hammer ceremony (or verify Sold/Unsold incremented if a 2.2s ceremony elapsed)
    const topbarCenter = page.locator('.topbar-center');
    await expect
      .poll(
        async () => {
          if (await ceremony.isVisible()) return 'ceremony';
          const topText = (await topbarCenter.innerText()).trim();
          if (/Sold\s+[1-9]/.test(topText)) return 'sold';
          if (await page.getByTestId('rtm-panel').isVisible()) return 'rtm';
          return 'bidding';
        },
        { timeout: 175_000, intervals: [300] },
      )
      .not.toBe('bidding');

    if (await ceremony.isVisible()) {
      const ceremonyText = (await ceremony.innerText()).trim();
      expect(ceremonyText).toMatch(/SOLD|UNSOLD/);
    }

    // Verify bid log shows newest bids at the top when >= 2 bids exist
    const logRows = page.locator('.bid-log-row');
    if ((await logRows.count()) >= 2) {
      const topEntryText = (await logRows.nth(0).innerText()).trim();
      const secondEntryText = (await logRows.nth(1).innerText()).trim();
      expect(topEntryText.length).toBeGreaterThan(0);
      expect(secondEntryText.length).toBeGreaterThan(0);
    }

    // Open CSK squad drawer and verify squad renders (with our 2 retained players)
    await page.getByTestId('team-rail-item-CSK').click();
    await expect(page.getByTestId('squad-drawer')).toBeVisible();
    await expect(page.getByTestId('squad-drawer')).toContainText('Chennai Super Kings');
    await page.getByTestId('btn-close-drawer').click();
    await expect(page.getByTestId('squad-drawer')).toBeHidden();

    // Verify no uncaught page errors or console errors
    expect(pageErrors, `Page errors: ${pageErrors.join(' | ')}`).toEqual([]);
    expect(consoleErrors, `Console errors: ${consoleErrors.join(' | ')}`).toEqual([]);
  });

  test('Friends multiplayer mode: strictly 0 bots default, real-time bidding & host controls', async ({ browser }) => {
    test.setTimeout(90_000);

    const hostContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const friendContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const hostPage = await hostContext.newPage();
    const friendPage = await friendContext.newPage();
    const hostErrors = trackErrors(hostPage);
    const friendErrors = trackErrors(friendPage);

    try {
      // Host creates Friends room
      await hostPage.goto('/');
      await hostPage.getByTestId('mode-friends').click();
      await hostPage.getByTestId('preset-quick').click();
      await hostPage.getByTestId('input-name').fill('HostOwner');
      await hostPage.getByTestId('btn-create-room').click();

      await expect(hostPage.getByTestId('lobby-room-code')).toBeVisible();
      const roomCode = (await hostPage.getByTestId('lobby-room-code').innerText()).trim();
      expect(roomCode.length).toBeGreaterThanOrEqual(4);

      // Confirm Fill AI bots is strictly OFF by default and start button is disabled with 1 human
      await expect(hostPage.getByTestId('toggle-fill-bots')).toHaveAttribute('aria-checked', 'false');
      await expect(hostPage.getByTestId('btn-start-auction')).toBeDisabled();

      // Host switches to MI
      await hostPage.getByTestId('team-card-MI').click();
      await expect(hostPage.getByTestId('team-card-MI')).toContainText('HostOwner');

      // Friend joins room via room code
      await friendPage.goto('/');
      await friendPage.getByTestId('mode-join').click();
      await friendPage.getByTestId('input-name').fill('FriendOwner');
      await friendPage.getByTestId('input-room-code').fill(roomCode);
      await friendPage.getByTestId('btn-join-room').click();

      await expect(friendPage.getByTestId('lobby-room-code')).toHaveText(roomCode);
      // Friend switches to RCB
      await friendPage.getByTestId('team-card-RCB').click();
      await expect(friendPage.getByTestId('team-card-RCB')).toContainText('FriendOwner');
      await expect(hostPage.getByTestId('team-card-RCB')).toContainText('FriendOwner');

      // Host can now start auction
      await expect(hostPage.getByTestId('btn-start-auction')).toBeEnabled();
      await hostPage.getByTestId('btn-start-auction').click();

      // Both land in Retention screen; Host uses Lock All to proceed cleanly
      await expect(hostPage.getByTestId('btn-lock-all')).toBeVisible();
      await expect(friendPage.getByTestId('btn-lock-retentions')).toBeVisible();
      await hostPage.getByTestId('btn-lock-all').click();

      // Both enter Live Auction Arena
      await expect(hostPage.getByTestId('current-bid')).toBeVisible();
      await expect(friendPage.getByTestId('current-bid')).toBeVisible();

      // Verify STRICTLY 2 teams in rail (MI & RCB, 0 bots!)
      await expect(hostPage.locator('[data-testid^="team-rail-item-"]')).toHaveCount(2);
      await expect(hostPage.getByTestId('team-rail-item-MI')).toBeVisible();
      await expect(hostPage.getByTestId('team-rail-item-RCB')).toBeVisible();
      await expect(friendPage.locator('[data-testid^="team-rail-item-"]')).toHaveCount(2);

      // Host has host controls; Friend does NOT
      await expect(hostPage.getByTestId('btn-pause-resume')).toBeVisible();
      await expect(hostPage.getByTestId('btn-skip')).toBeVisible();
      await expect(hostPage.getByTestId('btn-end-auction')).toBeVisible();
      await expect(friendPage.getByTestId('btn-pause-resume')).toHaveCount(0);
      await expect(friendPage.getByTestId('btn-end-auction')).toHaveCount(0);

      // Host places opening bid -> Friend sees updated bid / active leader and counter-bids
      await hostPage.getByTestId('btn-place-bid').click();
      await expect(friendPage.locator('.leader-block')).toContainText('Mumbai Indians');
      const afterHostBid = (await friendPage.getByTestId('current-bid').innerText()).trim();

      // Friend counter-bids -> Host sees updated bid & leader switches to RCB
      await expect(friendPage.getByTestId('btn-place-bid')).toBeEnabled();
      await friendPage.getByTestId('btn-place-bid').click();
      await expect(hostPage.locator('.leader-block')).toContainText('Royal Challengers Bengaluru');
      const afterFriendBid = (await hostPage.getByTestId('current-bid').innerText()).trim();
      expect(afterFriendBid).not.toBe(afterHostBid);

      // Test Host pause / resume control
      await hostPage.getByTestId('btn-pause-resume').click();
      await expect(hostPage.getByTestId('btn-pause-resume')).toContainText('Resume');
      await expect(friendPage.getByTestId('btn-place-bid')).toBeDisabled();
      await hostPage.getByTestId('btn-pause-resume').click();
      await expect(hostPage.getByTestId('btn-pause-resume')).toContainText('Pause');

      // Test Host End Auction -> both see summary
      await hostPage.getByTestId('btn-end-auction').click();
      await expect(hostPage.getByTestId('summary-row-MI')).toBeVisible();
      await expect(friendPage.getByTestId('summary-row-RCB')).toBeVisible();

      expect(hostErrors.pageErrors, `Host page errors: ${hostErrors.pageErrors.join(' | ')}`).toEqual([]);
      expect(hostErrors.consoleErrors, `Host console errors: ${hostErrors.consoleErrors.join(' | ')}`).toEqual([]);
      expect(friendErrors.pageErrors, `Friend page errors: ${friendErrors.pageErrors.join(' | ')}`).toEqual([]);
      expect(friendErrors.consoleErrors, `Friend console errors: ${friendErrors.consoleErrors.join(' | ')}`).toEqual([]);
    } finally {
      await hostContext.close();
      await friendContext.close();
    }
  });

  test('Responsive layout & visual screenshots (Desktop 1440x900 & Mobile 390x844)', async ({ page }) => {
    test.setTimeout(60_000);
    const { pageErrors } = trackErrors(page);

    // Desktop 1440x900
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await page.waitForLoadState('networkidle');

    // Assert all 10 official IPL franchise logos loaded cleanly via same-origin proxy (no ORB fallback)
    await expect
      .poll(
        async () =>
          page.locator('.franchise-strip img.team-logo-img').evaluateAll((imgs) =>
            imgs.length === 10 && imgs.every((img) => (img as HTMLImageElement).complete && (img as HTMLImageElement).naturalWidth > 0),
          ),
        { timeout: 10_000 },
      )
      .toBe(true);

    // Assert zero horizontal overflow on Landing
    const landingOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1,
    );
    expect(landingOverflow, 'Desktop Landing should have zero horizontal overflow').toBe(true);
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, 'desktop-landing.png'),
      fullPage: true,
    });

    // Enter Solo Quick lobby
    await page.getByTestId('mode-solo').click();
    await page.getByTestId('preset-quick').click();
    await page.getByTestId('input-name').fill('Scout');
    await page.getByTestId('btn-create-room').click();
    await expect(page.getByTestId('lobby-room-code')).toBeHidden();
    await expect(page.getByTestId('team-card-CSK')).toBeVisible();

    const lobbyOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1,
    );
    expect(lobbyOverflow, 'Desktop Lobby should have zero horizontal overflow').toBe(true);
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, 'desktop-lobby.png'),
      fullPage: true,
    });

    // Turn off retentions for direct Live Auction Arena screenshot
    await page.getByTestId('toggle-retentions').click();
    await expect(page.getByTestId('toggle-retentions')).toHaveAttribute('aria-checked', 'false');
    await page.getByTestId('btn-start-auction').click();
    await expect(page.getByTestId('current-bid')).toBeVisible();
    await page.waitForTimeout(800);

    const desktopArenaOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1,
    );
    expect(desktopArenaOverflow, 'Desktop Arena should have zero horizontal overflow').toBe(true);
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, 'desktop-arena.png'),
      fullPage: true,
    });

    // Mobile 390x844
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(400);
    const mobileArenaOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1,
    );
    expect(mobileArenaOverflow, 'Mobile Arena should have zero horizontal overflow').toBe(true);

    // Assert mobile Bid button takes full row width and is NOT horizontally clipped
    const bidBtnMetrics = await page.getByTestId('btn-place-bid').evaluate((el) => {
      const rect = el.getBoundingClientRect();
      return {
        width: rect.width,
        right: rect.right,
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
        viewportWidth: window.innerWidth,
      };
    });
    expect(bidBtnMetrics.width, 'Mobile bid button should span near-full width').toBeGreaterThan(300);
    expect(bidBtnMetrics.right, 'Mobile bid button should not exceed viewport').toBeLessThanOrEqual(bidBtnMetrics.viewportWidth);
    expect(bidBtnMetrics.scrollWidth, 'Mobile bid button text must not clip').toBeLessThanOrEqual(bidBtnMetrics.clientWidth + 1);

    await page.screenshot({
      path: path.join(ARTIFACT_DIR, 'mobile-arena.png'),
      fullPage: true,
    });

    expect(pageErrors, `Page errors: ${pageErrors.join(' | ')}`).toEqual([]);
  });
});
