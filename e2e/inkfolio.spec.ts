import { expect, test, type Page } from '@playwright/test';

function trackConsoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (err) => {
    errors.push(`pageerror: ${err.message}`);
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      errors.push(`console.error: ${msg.text()}`);
    }
  });
  return errors;
}

async function seedEnglishLocale(page: Page): Promise<void> {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('inkfolio:lang', 'en');
    } catch {
      // Ignore storage failures in restricted contexts
    }
  });
}

test.describe('InkFolio E2E Suite', () => {
  test('landing page loads real screenshots, switches theme/language, and has no overflow', async ({
    page,
  }) => {
    const errors = trackConsoleErrors(page);
    await seedEnglishLocale(page);

    await page.goto('/');
    await page.waitForLoadState('networkidle');

    // Verify all visible images loaded with non-zero dimensions
    const brokenImages = await page.evaluate(() => {
      const imgs = Array.from(document.querySelectorAll('img'));
      return imgs
        .filter((img) => !img.complete || img.naturalWidth === 0)
        .map((img) => img.getAttribute('src') || '<empty>');
    });
    expect(brokenImages).toEqual([]);

    // Verify no horizontal overflow
    const hasOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1
    );
    expect(hasOverflow).toBe(false);

    // Switch theme to Dark
    await page.locator('header button[title*="theme" i], header button[title*="Giao diện" i]').first().click();
    await page.getByRole('button', { name: /Dark/i }).first().click();

    // Switch language to Vietnamese and back to English
    await page.locator('header button[title*="language" i], header button[title*="Ngôn ngữ" i]').first().click();
    await page.getByRole('button', { name: /Tiếng Việt/i }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', /^vi/i);

    await page.locator('header button[title*="Ngôn ngữ" i], header button[title*="language" i]').first().click();
    await page.getByRole('button', { name: /English/i }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', /^en/i);

    expect(errors).toEqual([]);
  });

  test('workspace drawing, undo/redo, modals (search, export, OCR empty-state), and split view', async ({
    page,
  }) => {
    const errors = trackConsoleErrors(page);
    await seedEnglishLocale(page);

    await page.goto('/app/');
    await page.waitForSelector('header');
    await page.waitForSelector('canvas');

    const undoBtn = page.getByRole('button', { name: 'Undo' });
    const redoBtn = page.getByRole('button', { name: 'Redo' });

    // Draw a stroke on the first visible page container
    const pageEl = page.locator('[id^="page-"]').first();
    const box = await pageEl.boundingBox();
    expect(box).not.toBeNull();
    const startX = box!.x + 140;
    const startY = box!.y + 180;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX + 120, startY + 60, { steps: 6 });
    await page.mouse.move(startX + 200, startY + 20, { steps: 6 });
    await page.mouse.up();

    // Undo / Redo execute cleanly
    await expect(undoBtn).toBeEnabled({ timeout: 5_000 });
    await undoBtn.click();
    await expect(redoBtn).toBeEnabled({ timeout: 5_000 });
    await redoBtn.click();

    // Open & close Search modal
    await page.getByTitle(/Search/i).click();
    await expect(page.getByPlaceholder(/Search/i)).toBeVisible();
    await page.keyboard.press('Escape');

    // Open & close Export modal
    await page.getByTitle(/Export/i).click();
    await expect(page.getByText(/PDF/i).first()).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByText(/Export & Backup/i)).toHaveCount(0);

    // Open OCR modal and verify auto-index section is visible
    await page.locator('button[title*="handwritten" i]').first().click();
    await expect(page.getByText(/Auto-index handwriting in background/i)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByText(/Auto-index handwriting in background/i)).toHaveCount(0);

    // Toggle Split View on and off
    const splitBtn = page.locator('button[title*="Split" i]').first();
    await splitBtn.click();
    await expect(page.locator('[role="separator"][aria-orientation="vertical"]')).toBeVisible();
    await splitBtn.click();
    await expect(page.locator('[role="separator"][aria-orientation="vertical"]')).toHaveCount(0);

    // Draw a Study Tape revision mask and tap to reveal/hide
    await page.getByTestId('tool-tape-btn').click();
    const tapeBox = await pageEl.boundingBox();
    expect(tapeBox).not.toBeNull();
    await page.mouse.move(tapeBox!.x + 120, tapeBox!.y + 260);
    await page.mouse.down();
    await page.mouse.move(tapeBox!.x + 280, tapeBox!.y + 300, { steps: 6 });
    await page.mouse.up();
    const tapeItem = page.getByTestId('study-tape-item').first();
    await expect(tapeItem).toBeVisible();
    await expect(tapeItem).toHaveAttribute('title', /Click to reveal/i);
    await tapeItem.click();
    await expect(tapeItem).toHaveAttribute('title', /Click to hide/i);

    expect(errors).toEqual([]);
  });

  test('responsive TopBar at 860x720 shows overflow menu with zero horizontal overlap', async ({
    page,
  }) => {
    const errors = trackConsoleErrors(page);
    await seedEnglishLocale(page);

    await page.setViewportSize({ width: 860, height: 720 });
    await page.goto('/app/');
    await page.waitForSelector('header');

    // Overflow button must be visible at 860px (< lg breakpoint)
    const moreBtn = page.getByRole('button', { name: /More tools/i });
    await expect(moreBtn).toBeVisible();

    // Check left/title cluster does not overlap right toolbar cluster
    const overlap = await page.evaluate(() => {
      const header = document.querySelector('header');
      if (!header || header.children.length < 2) return 0;
      const leftRect = header.children[0].getBoundingClientRect();
      const rightRect = header.children[header.children.length - 1].getBoundingClientRect();
      return Math.max(0, leftRect.right - rightRect.left);
    });
    expect(overlap).toBeLessThanOrEqual(0.5);

    // Open overflow menu and verify overflow actions appear
    await moreBtn.click();
    await expect(page.getByRole('button', { name: /Focus mode/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Cloud$/i })).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('infinite canvas HUD supports minimap, add mind-map card, expand, fit, and center', async ({
    page,
  }) => {
    const errors = trackConsoleErrors(page);
    await seedEnglishLocale(page);

    await page.goto('/app/');
    await page.waitForSelector('header');

    // Open New Notebook modal from TabBar "+" button
    await page.locator('button[title*="New notebook" i]').first().click();
    await page.locator('form input').first().fill('Infinite E2E Board');
    await page.locator('form select').nth(1).selectOption('infinite');
    await page.locator('form button[type="submit"]').click();

    // Verify Infinite Canvas HUD and Minimap appear with initial dimensions
    const hud = page.getByTestId('infinite-canvas-hud');
    await expect(hud).toBeVisible();
    await expect(page.getByTestId('infinite-minimap')).toBeVisible();
    await expect(page.getByTestId('infinite-canvas-size')).toHaveText('1600 × 2000');

    // Add a mind-map card and verify a new text block appears on the page
    await page.getByTestId('infinite-add-node-btn').click();
    await expect(page.locator('[id^="page-"]').getByText(/New Idea/i).first()).toBeVisible();

    // Expand canvas by +400px in both dimensions
    await page.getByTestId('infinite-expand-btn').click();
    await expect(page.getByTestId('infinite-canvas-size')).toHaveText('2000 × 2400');

    // Exercise Fit to Content & Center View controls
    await page.getByTestId('infinite-fit-btn').click();
    await page.getByTestId('infinite-center-btn').click();
    await expect(page.getByTestId('infinite-fit-btn')).toContainText('100%');

    expect(errors).toEqual([]);
  });

  test('sync conflict banner opens ConflictDiffModal and resolves cleanly', async ({ page }) => {
    const errors = trackConsoleErrors(page);
    await seedEnglishLocale(page);

    await page.goto('/app/');
    await page.waitForSelector('header');

    // Seed an original notebook + a matching conflict copy directly into IndexedDB
    await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open('inkfolio-db', 1);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const now = Date.now();
      const origPage = {
        id: 'p-e2e-1',
        width: 794,
        height: 1123,
        template: 'ruled',
        lineSpacing: 32,
        strokes: [
          {
            id: 's-orig-1',
            tool: 'ballpoint',
            color: '#18181b',
            size: 2,
            opacity: 1,
            points: [
              { x: 100, y: 100, pressure: 0.5, tiltX: 0, tiltY: 0, t: now - 2000 },
              { x: 240, y: 160, pressure: 0.5, tiltX: 0, tiltY: 0, t: now - 1900 },
            ],
            bbox: { minX: 100, minY: 100, maxX: 240, maxY: 160 },
          },
        ],
        textBlocks: [],
        imageBlocks: [],
      };
      const confPage = {
        ...origPage,
        strokes: [
          ...origPage.strokes,
          {
            id: 's-conf-2',
            tool: 'fountain',
            color: '#2563eb',
            size: 3,
            opacity: 1,
            points: [
              { x: 120, y: 260, pressure: 0.6, tiltX: 0, tiltY: 0, t: now - 1000 },
              { x: 300, y: 310, pressure: 0.6, tiltX: 0, tiltY: 0, t: now - 900 },
            ],
            bbox: { minX: 120, minY: 260, maxX: 300, maxY: 310 },
          },
        ],
      };
      const originalNb = {
        id: 'nb-e2e-orig',
        title: 'E2E Sync Note',
        folderId: null,
        tags: [],
        coverColor: '#2563eb',
        defaultTemplate: 'ruled',
        defaultPageSize: 'a4',
        starred: false,
        createdAt: now - 5000,
        updatedAt: now - 2000,
        pages: [origPage],
      };
      const conflictNb = {
        ...originalNb,
        id: 'nb-conflict-e2e-1',
        title: 'E2E Sync Note (Conflict copy)',
        conflictOfNotebookId: 'nb-e2e-orig',
        updatedAt: now - 500,
        pages: [confPage],
      };

      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('notebooks', 'readwrite');
        const store = tx.objectStore('notebooks');
        store.put(originalNb);
        store.put(conflictNb);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    });

    await page.reload();
    await page.waitForSelector('aside');

    // Conflict banner and Compare & Merge button must appear
    const compareBtn = page.getByRole('button', { name: /Compare & Merge/i });
    await expect(compareBtn).toBeVisible();
    await compareBtn.click();

    // ConflictDiffModal shows comparison and resolves via "Keep original & discard conflict"
    await expect(page.getByText(/Compare & Resolve Sync Conflict/i)).toBeVisible();
    await expect(page.getByText(/Modified/i).first()).toBeVisible();
    await page.getByRole('button', { name: /Keep original & discard conflict/i }).click();

    // Banner and conflict copy are cleared
    await expect(page.getByRole('button', { name: /Compare & Merge/i })).toHaveCount(0);
    await expect(page.getByText(/sync conflict copies/i)).toHaveCount(0);

    expect(errors).toEqual([]);
  });

  test('drawing tools, live scratch-out + undo, 3-level sensitivity, ruler, and toolbar collapse', async ({
    page,
  }) => {
    const errors = trackConsoleErrors(page);
    await seedEnglishLocale(page);

    await page.goto('/app/');
    await page.waitForSelector('header');
    await page.waitForSelector('canvas');

    const pageEl = page.locator('[id^="page-"]').first();
    const box = await pageEl.boundingBox();
    expect(box).not.toBeNull();

    // Draw a clear horizontal stroke with ballpoint pen
    await page.getByTestId('tool-ballpoint-btn').click();
    const yLine = box!.y + 220;
    await page.mouse.move(box!.x + 140, yLine);
    await page.mouse.down();
    await page.mouse.move(box!.x + 280, yLine, { steps: 10 });
    await page.mouse.up();

    // Perform a 4-pass back-and-forth scratch-out scribble directly over the line
    await page.mouse.move(box!.x + 132, yLine - 12);
    await page.mouse.down();
    await page.mouse.move(box!.x + 288, yLine - 8, { steps: 8 });
    await page.mouse.move(box!.x + 134, yLine + 2, { steps: 8 });
    await page.mouse.move(box!.x + 286, yLine + 8, { steps: 8 });
    await page.mouse.move(box!.x + 135, yLine + 14, { steps: 8 });
    await page.mouse.up();

    // Verify scratch-out toast triggered and click its Undo action button
    await expect(page.getByText(/Scratched out/i)).toBeVisible({ timeout: 5_000 });
    await page.getByRole('button', { name: 'Undo' }).last().click();

    // Open Gestures & Paper settings and cycle 3-level sensitivity
    await page.getByTitle('Gestures & Paper settings').click();
    const strictBtn = page.getByTestId('scratchout-sensitivity-strict');
    const sensitiveBtn = page.getByTestId('scratchout-sensitivity-sensitive');
    const balancedBtn = page.getByTestId('scratchout-sensitivity-balanced');

    await strictBtn.click();
    await expect(strictBtn).toHaveAttribute('aria-pressed', 'true');
    await sensitiveBtn.click();
    await expect(sensitiveBtn).toHaveAttribute('aria-pressed', 'true');
    await balancedBtn.click();
    await expect(balancedBtn).toHaveAttribute('aria-pressed', 'true');
    // Close settings popover
    await page.getByTitle('Gestures & Paper settings').click();

    // Toggle straight ruler on and off
    const rulerBtn = page.getByTitle('Straight ruler (R)');
    await rulerBtn.click();
    await rulerBtn.click();

    // Collapse and re-expand floating toolbar
    await page.getByTestId('toolbar-collapse-btn').click();
    await expect(page.getByTestId('toolbar-expand-btn')).toBeVisible();
    await page.getByTestId('toolbar-expand-btn').click();
    await expect(page.getByTestId('tool-ballpoint-btn')).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('markdown + KaTeX text block renders safely against XSS and multi-theme switching works', async ({
    page,
  }) => {
    const errors = trackConsoleErrors(page);
    await seedEnglishLocale(page);

    let alertTriggered = false;
    page.on('dialog', async (dialog) => {
      alertTriggered = true;
      await dialog.dismiss();
    });

    await page.goto('/app/');
    await page.waitForSelector('header');
    await page.waitForSelector('canvas');

    const pageEl = page.locator('[id^="page-"]').first();
    const box = await pageEl.boundingBox();
    expect(box).not.toBeNull();

    // Spawn a text block with Markdown, KaTeX math, and an XSS payload
    await page.getByTestId('tool-text-btn').click();
    await page.mouse.click(box!.x + 160, box!.y + 240);
    const textarea = pageEl.locator('textarea').first();
    await expect(textarea).toBeVisible();
    await textarea.fill('**Bold Heading** $E = mc^2$ <img src=x onerror=alert(1)>');
    // Click outside to commit/blur the editor into rendered markdown
    await page.mouse.click(box!.x + 40, box!.y + 40);

    await expect(
      pageEl.locator('.markdown-body strong', { hasText: 'Bold Heading' }).first()
    ).toBeVisible();
    await expect(pageEl.locator('.markdown-body .katex').first()).toBeVisible();
    expect(await pageEl.locator('.markdown-body img[onerror]').count()).toBe(0);
    expect(alertTriggered).toBe(false);

    // Cycle through multiple themes
    const themeTrigger = page.locator('header button[title*="Theme" i]').first();
    for (const [label, expectedAttr] of [
      [/Warm Sepia/i, 'sepia'],
      [/Charcoal Dark/i, 'dark'],
      [/^Nord$/i, 'nord'],
      [/Light Paper/i, 'light'],
    ] as const) {
      await themeTrigger.click();
      await page.getByRole('button', { name: label }).first().click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', expectedAttr);
    }

    expect(errors).toEqual([]);
  });

  test('sidebar folder creation, notebook tags, add page, and page overview modal', async ({
    page,
  }) => {
    const errors = trackConsoleErrors(page);
    await seedEnglishLocale(page);

    await page.goto('/app/');
    await page.waitForSelector('aside');
    await page.waitForSelector('header');

    // Create a new folder in sidebar
    await page.getByTitle('New folder').click();
    const folderInput = page.locator('aside input:visible').first();
    await expect(folderInput).toBeVisible();
    await folderInput.fill('E2E Folder');
    await folderInput.press('Enter');
    await expect(page.locator('aside').getByRole('button', { name: 'E2E Folder' })).toBeVisible();

    // Add a tag in TopBar
    await page.getByTitle('Add tag').click();
    const tagInput = page.locator('header input').first();
    await expect(tagInput).toBeVisible();
    await tagInput.fill('math');
    await tagInput.press('Enter');
    await expect(page.locator('header').getByText('#math')).toBeVisible();

    // Add a second page via page header and inspect Page Overview modal
    await page.getByRole('button', { name: 'Add page', exact: true }).first().click();
    await page.getByTitle('Page overview (Ctrl+G)').click();
    await expect(page.getByText(/Page Overview/i).first()).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);

    expect(errors).toEqual([]);
  });

  test('cloud sync modal (GitHub/WebDAV + E2EE UI) and help modal open and close cleanly', async ({
    page,
  }) => {
    const errors = trackConsoleErrors(page);
    await seedEnglishLocale(page);

    await page.goto('/app/');
    await page.waitForSelector('header');

    // Open Cloud Sync modal
    await page.getByTitle(/Sync notebooks across devices/i).click();
    const cloudDialog = page.getByTestId('cloud-sync-modal');
    await expect(cloudDialog).toBeVisible();
    const githubTab = cloudDialog.getByRole('button', { name: /^GitHub$/i });
    const webdavTab = cloudDialog.getByRole('button', { name: /^WebDAV$/i });
    await expect(githubTab).toBeVisible();
    await expect(webdavTab).toBeVisible();

    // Switch between WebDAV and GitHub tabs & confirm E2EE passphrase UI renders
    await webdavTab.click();
    await expect(cloudDialog.getByText(/E2EE|encrypt/i).first()).toBeVisible();
    await githubTab.click();
    await expect(cloudDialog.getByText(/E2EE|encrypt/i).first()).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(cloudDialog).toHaveCount(0);

    // Open Help modal, switch to Gestures & Tips and About tabs (confirm updater button), then close
    await page.getByTitle('User Guide & Shortcuts (?)').click();
    await expect(page.getByText(/InkFolio Quick Guide/i)).toBeVisible();
    await page.getByRole('button', { name: /Gestures & Tips/i }).click();
    await expect(page.getByText(/Scratch-out to Erase/i)).toBeVisible();
    await page.getByRole('button', { name: /^About$/i }).click();
    await expect(page.getByTestId('check-updates-btn')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByText(/InkFolio Quick Guide/i)).toHaveCount(0);

    expect(errors).toEqual([]);
  });

  test('notebook and scratch-out sensitivity persist in IndexedDB across reload', async ({
    page,
  }) => {
    const errors = trackConsoleErrors(page);
    await seedEnglishLocale(page);

    await page.goto('/app/');
    await page.waitForSelector('header');

    // Create a fresh notebook
    await page.locator('button[title*="New notebook" i]').first().click();
    await page.locator('form input').first().fill('Persistence Check');
    await page.locator('form button[type="submit"]').click();
    await expect(page.locator('header').getByText('Persistence Check')).toBeVisible();

    // Set Scratch-Out sensitivity to Strict
    await page.getByTitle('Gestures & Paper settings').click();
    await page.getByTestId('scratchout-sensitivity-strict').click();
    await expect(page.getByTestId('scratchout-sensitivity-strict')).toHaveAttribute(
      'aria-pressed',
      'true'
    );

    // Wait briefly for debounced IndexedDB persistence
    await page.waitForTimeout(800);
    await page.reload();
    await page.waitForSelector('aside');

    // Verify notebook and sensitivity survived reload
    await expect(page.locator('aside').getByText('Persistence Check')).toBeVisible();
    await page.getByTitle('Gestures & Paper settings').click();
    await expect(page.getByTestId('scratchout-sensitivity-strict')).toHaveAttribute(
      'aria-pressed',
      'true'
    );

    expect(errors).toEqual([]);
  });

  test('offline math OCR option renders and two-tab E2EE collab syncs markdown block live', async ({
    browser,
  }) => {
    const context = await browser.newContext();
    const page1 = await context.newPage();
    const page2 = await context.newPage();
    const errors1 = trackConsoleErrors(page1);
    const errors2 = trackConsoleErrors(page2);
    await seedEnglishLocale(page1);
    await seedEnglishLocale(page2);

    await page1.goto('/app/');
    await page1.waitForSelector('header');
    await page1.waitForSelector('canvas');

    // Verify Offline Math OCR option appears inside OCR modal
    await page1.locator('button[title*="handwritten" i]').first().click();
    const providerSelect = page1.locator('select').last();
    await expect(providerSelect.locator('option[value="local-math"]')).toHaveCount(1);
    await page1.keyboard.press('Escape');

    // Host a live E2EE collab room from Tab 1
    await page1.getByTestId('topbar-collab-btn').click();
    await page1.getByTestId('collab-start-btn').click();
    const inviteInput = page1.getByTestId('collab-invite-url');
    await expect(inviteInput).toBeVisible();
    const inviteUrl = await inviteInput.inputValue();
    expect(inviteUrl).toContain('#collab=');
    await page1.keyboard.press('Escape');

    // Join from Tab 2 using the #collab=... invite fragment
    await page2.goto(inviteUrl);
    await page2.waitForSelector('header');
    await page2.waitForSelector('canvas');

    // Tab 1 creates a text block -> Tab 2 must receive it live over Yjs + AES-256-GCM BroadcastChannel
    const pageEl1 = page1.locator('[id^="page-"]').first();
    const box1 = await pageEl1.boundingBox();
    expect(box1).not.toBeNull();
    await page1.getByTestId('tool-text-btn').click();
    await page1.mouse.click(box1!.x + 150, box1!.y + 240);
    const ta1 = pageEl1.locator('textarea').first();
    await expect(ta1).toBeVisible();
    await ta1.fill('Collab Live Sync E2EE');
    await page1.mouse.click(box1!.x + 30, box1!.y + 30);

    await expect(
      page2.locator('[id^="page-"]').first().getByText('Collab Live Sync E2EE').first()
    ).toBeVisible({ timeout: 10_000 });

    expect(errors1).toEqual([]);
    expect(errors2).toEqual([]);
    await context.close();
  });
});
