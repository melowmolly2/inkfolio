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
        const req = indexedDB.open('inkfolio-db');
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
    const editor = pageEl.locator('[data-testid="live-markdown-editor"] .cm-content').first();
    await expect(editor).toBeVisible();
    await editor.fill('# Live Heading\n**Bold Heading** $E = mc^2$ <img src=x onerror=alert(1)>');
    // Verify Obsidian-style Live Preview formats the heading while editing (no visible `#`)
    await expect(pageEl.locator('[data-testid="live-markdown-editor"] .cm-lp-h1')).toContainText(
      'Live Heading'
    );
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

    // Add pages via both "insert below" and "insert above" page header buttons and inspect Page Overview modal
    const pagesBefore = await page.locator('[id^="page-"]').count();
    await page.getByRole('button', { name: 'Add page', exact: true }).first().click();
    await expect(page.locator('[id^="page-"]')).toHaveCount(pagesBefore + 1);
    await page.getByTestId('page-add-above-btn').first().click();
    await expect(page.locator('[id^="page-"]')).toHaveCount(pagesBefore + 2);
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

    // Poll IndexedDB until both the new notebook and sensitivity setting are persisted
    await expect
      .poll(
        async () =>
          page.evaluate(async () => {
            const db = await new Promise<IDBDatabase>((resolve, reject) => {
              const req = indexedDB.open('inkfolio-db');
              req.onsuccess = () => resolve(req.result);
              req.onerror = () => reject(req.error);
            });
            try {
              const hasNotebook = await new Promise<boolean>((resolve, reject) => {
                const tx = db.transaction('notebooks', 'readonly');
                const req = tx.objectStore('notebooks').getAll();
                req.onsuccess = () =>
                  resolve(
                    (req.result as Array<{ title?: string }>).some(
                      (nb) => nb.title === 'Persistence Check'
                    )
                  );
                req.onerror = () => reject(req.error);
              });
              const sensitivity = await new Promise<unknown>((resolve, reject) => {
                const tx = db.transaction('meta', 'readonly');
                const req = tx.objectStore('meta').get('scratchOutSensitivity');
                req.onsuccess = () =>
                  resolve((req.result as { value?: unknown } | undefined)?.value ?? null);
                req.onerror = () => reject(req.error);
              });
              return { hasNotebook, sensitivity };
            } finally {
              db.close();
            }
          }),
        { timeout: 5_000 }
      )
      .toEqual({ hasNotebook: true, sensitivity: 'strict' });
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
    const ta1 = pageEl1.locator('[data-testid="live-markdown-editor"] .cm-content').first();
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

  test('native snip tool pastes region to blank page below and toggles Smart Dark', async ({
    page,
  }) => {
    const errors = trackConsoleErrors(page);
    await seedEnglishLocale(page);

    await page.addInitScript(() => {
      const w = window as unknown as {
        __clipWrites: string[][];
        __clipWriteTexts: string[];
      };
      w.__clipWrites = [];
      w.__clipWriteTexts = [];
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          write: async (items: ClipboardItem[]) => {
            const types = items.map((it) => [...it.types]).flat();
            w.__clipWrites.push(types);
          },
          writeText: async (txt: string) => {
            w.__clipWriteTexts.push(txt);
          },
          read: async () => [],
        },
      });
    });

    await page.goto('/app/');
    await page.waitForSelector('header');
    await page.waitForSelector('canvas');

    const pagesBefore = await page.locator('[id^="page-"]').count();
    const firstPage = page.locator('[id^="page-"]').first();
    const box = await firstPage.boundingBox();
    expect(box).not.toBeNull();

    // Draw a mark so the snip region contains visible ink
    await page.getByTestId('tool-ballpoint-btn').click();
    await page.mouse.move(box!.x + 120, box!.y + 150);
    await page.mouse.down();
    await page.mouse.move(box!.x + 260, box!.y + 190, { steps: 6 });
    await page.mouse.up();

    // Switch to native Snip tool via toolbar button
    await page.getByTestId('tool-snip-btn').click();
    await page.mouse.move(box!.x + 100, box!.y + 120);
    await page.mouse.down();
    await page.mouse.move(box!.x + 300, box!.y + 240, { steps: 6 });

    // Verify live spotlight scrim and border are visibly drawn on the interactive active canvas DURING drag
    const activeCanvas = firstPage.locator('canvas:not(.pointer-events-none)').first();
    await expect
      .poll(
        async () =>
          activeCanvas.evaluate((canvasEl) => {
            const c = canvasEl as HTMLCanvasElement;
            const ctx = c.getContext('2d');
            if (!ctx || c.width === 0 || c.height === 0) {
              return { outsideAlpha: 0, insideAlpha: 255, hasBorder: false };
            }
            const rect = c.getBoundingClientRect();
            const sx = c.width / Math.max(1, rect.width);
            const sy = c.height / Math.max(1, rect.height);
            const sampleAlpha = (lx: number, ly: number) =>
              ctx.getImageData(
                Math.min(c.width - 1, Math.max(0, Math.round(lx * sx))),
                Math.min(c.height - 1, Math.max(0, Math.round(ly * sy))),
                1,
                1
              ).data[3];
            const outsideAlpha = sampleAlpha(20, 20);
            const insideAlpha = sampleAlpha(200, 180);
            // Scan near expected left edge of drag (x=100, y=180) for crisp blue border pixels
            let hasBorder = false;
            for (let dx = -4; dx <= 4; dx++) {
              const px = ctx.getImageData(
                Math.min(c.width - 1, Math.max(0, Math.round((100 + dx) * sx))),
                Math.min(c.height - 1, Math.max(0, Math.round(180 * sy))),
                1,
                1
              ).data;
              if (px[3] > 200 && px[2] > 180 && px[0] < 100) {
                hasBorder = true;
                break;
              }
            }
            return { hasScrim: outsideAlpha > 20, insideAlpha, hasBorder };
          }),
        { timeout: 5_000 }
      )
      .toEqual({
        hasScrim: true,
        insideAlpha: 0,
        hasBorder: true,
      });

    await page.mouse.up();

    // Post-release selection box & action bar are visible
    const snipBox = page.getByTestId('snip-selection-box');
    await expect(snipBox).toBeVisible();
    const initialSnipBox = await snipBox.boundingBox();
    expect(initialSnipBox).not.toBeNull();

    // Drag the bottom-right corner handle to resize the snip selection box
    const seHandle = page.getByTestId('snip-handle-se');
    const seBox = await seHandle.boundingBox();
    expect(seBox).not.toBeNull();
    await page.mouse.move(seBox!.x + seBox!.width / 2, seBox!.y + seBox!.height / 2);
    await page.mouse.down();
    await page.mouse.move(seBox!.x + seBox!.width / 2 + 40, seBox!.y + seBox!.height / 2 + 30, {
      steps: 4,
    });
    await page.mouse.up();
    const resizedSnipBox = await snipBox.boundingBox();
    expect(resizedSnipBox!.width).toBeGreaterThan(initialSnipBox!.width + 20);
    expect(resizedSnipBox!.height).toBeGreaterThan(initialSnipBox!.height + 15);

    const pasteBelowBtn = page.getByTestId('snip-to-page-below-btn');
    await expect(pasteBelowBtn).toBeVisible();

    // Right-click menu works while in Snip mode and surfaces Snip actions + Paste
    await page.mouse.click(box!.x + 200, box!.y + 180, { button: 'right' });
    const ctxMenu = page.locator('[data-inkfolio-context-menu="true"] > div');
    await expect(ctxMenu).toBeVisible();
    const ctxSnipActions = ctxMenu.getByTestId('ctx-snip-actions');
    await expect(ctxSnipActions).toBeVisible();
    await expect(ctxMenu.getByRole('button', { name: 'Paste', exact: true })).toBeVisible();

    // Paste onto blank page below straight from the right-click context menu
    await ctxSnipActions.getByRole('button', { name: /Paste to page below/i }).click();

    // Wait for composite snip save and paste toast (reuses empty page below or inserts a fresh blank page)
    await expect(page.getByText(/Snip inserted onto blank page below/i)).toBeVisible({
      timeout: 10_000,
    });
    expect(await page.locator('[id^="page-"]').count()).toBeGreaterThanOrEqual(
      Math.max(2, pagesBefore)
    );

    // "Paste to page below" also copies PNG image to OS clipboard without writing marker text
    const clipInfo = await page.evaluate(() => {
      const w = window as unknown as {
        __clipWrites: string[][];
        __clipWriteTexts: string[];
      };
      return { writes: w.__clipWrites, writeTexts: w.__clipWriteTexts };
    });
    expect(clipInfo.writes.length).toBeGreaterThanOrEqual(1);
    expect(clipInfo.writes[0]).toContain('image/png');
    expect(clipInfo.writeTexts).toEqual([]);

    // Smart Dark toggle button appears on the selected pasted image block
    const smartDarkBtn = page.getByTestId('image-smart-dark-btn').first();
    await expect(smartDarkBtn).toBeVisible({ timeout: 5_000 });
    await expect(smartDarkBtn).toHaveAttribute('aria-pressed', 'true');
    await smartDarkBtn.click();
    await expect(smartDarkBtn).toHaveAttribute('aria-pressed', 'false');

    expect(errors).toEqual([]);
  });

  test('PWA service worker precaches app shell and reloads cleanly while offline', async ({
    browser,
  }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors = trackConsoleErrors(page);
    await seedEnglishLocale(page);

    await page.goto('/app/');
    await page.waitForSelector('header');
    await page.waitForSelector('canvas');

    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller) {
        await new Promise<void>((resolve) => {
          navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), {
            once: true,
          });
        });
      }
    });

    await context.setOffline(true);
    await page.reload();
    await page.waitForSelector('header');
    await page.waitForSelector('canvas');

    expect(errors).toEqual([]);
    await context.close();
  });

  test('text box supports 10-72px font size, text color, and right-click edit/select after switching to pen', async ({
    page,
  }) => {
    const errors = trackConsoleErrors(page);
    await seedEnglishLocale(page);

    await page.goto('/app/');
    await page.waitForSelector('header');
    await page.waitForSelector('canvas');

    const firstPage = page.locator('[id^="page-"]').first();
    const box = await firstPage.boundingBox();
    expect(box).not.toBeNull();

    // Create a text box
    await page.getByTestId('tool-text-btn').click();
    await page.mouse.click(box!.x + 160, box!.y + 220);
    const textarea = firstPage.locator('[data-testid="live-markdown-editor"] .cm-content').first();
    await expect(textarea).toBeVisible();
    await textarea.fill('Resizable Note');

    // Change font size via preset dropdown + A+ button + pick non-black color swatch
    const sizeSelect = firstPage.getByTestId('text-font-size-select');
    await sizeSelect.selectOption('32');
    await expect(sizeSelect).toHaveValue('32');
    await firstPage.getByTestId('text-font-inc').click();
    await expect(sizeSelect).toHaveValue('33');
    await firstPage.getByTestId('text-color-swatch').nth(1).click();

    // Keep typing without manually re-focusing the textarea
    await page.keyboard.type(' Updated');

    // Click outside to commit
    await page.mouse.click(box!.x + 30, box!.y + 30);
    const rendered = firstPage.locator('.markdown-body', { hasText: 'Resizable Note Updated' }).first();
    await expect(rendered).toBeVisible();
    expect(await rendered.evaluate((el) => (el as HTMLElement).style.fontSize)).toBe('33px');

    // Switch to Ballpoint pen so the text box overlay becomes pointer-events-none
    await page.getByTestId('tool-ballpoint-btn').click();

    // Right-click directly over the text box -> open context menu -> Edit text box
    const renderedBox = await rendered.boundingBox();
    expect(renderedBox).not.toBeNull();
    await page.mouse.click(
      renderedBox!.x + renderedBox!.width / 2,
      renderedBox!.y + renderedBox!.height / 2,
      { button: 'right' }
    );
    const ctxTextActions = page.getByTestId('ctx-text-actions');
    await expect(ctxTextActions).toBeVisible();
    await ctxTextActions.getByTestId('ctx-edit-text-btn').click();

    const reopenedTextarea = firstPage.locator('[data-testid="live-markdown-editor"] .cm-content').first();
    await expect(reopenedTextarea).toBeVisible();
    await expect(reopenedTextarea).toContainText('Resizable Note Updated');
    await expect(firstPage.getByTestId('text-font-size-select')).toHaveValue('33');
    await reopenedTextarea.fill('Resizable Note Updated!');
    await page.mouse.click(box!.x + 30, box!.y + 30);
    await expect(
      firstPage.locator('.markdown-body', { hasText: 'Resizable Note Updated!' }).first()
    ).toBeVisible();

    // Right-click again -> Select / move text box
    const updatedBox = await firstPage
      .locator('.markdown-body', { hasText: 'Resizable Note Updated!' })
      .first()
      .boundingBox();
    expect(updatedBox).not.toBeNull();
    await page.mouse.click(
      updatedBox!.x + updatedBox!.width / 2,
      updatedBox!.y + updatedBox!.height / 2,
      { button: 'right' }
    );
    await page.getByTestId('ctx-select-text-btn').click();
    await expect(page.getByTitle('Delete selection (Delete)')).toBeVisible();

    // Right-click again -> Open expanded editor modal
    await page.mouse.click(
      updatedBox!.x + updatedBox!.width / 2,
      updatedBox!.y + updatedBox!.height / 2,
      { button: 'right' }
    );
    await page.getByTestId('ctx-expand-text-btn').click();
    const editorModal = page.getByTestId('text-editor-modal');
    await expect(editorModal).toBeVisible();

    // Insert Markdown table and verify live preview renders a <table>
    await editorModal.getByTestId('text-editor-insert-table').click();
    await expect(editorModal.getByTestId('text-editor-preview').locator('table')).toBeVisible();

    // Change font size inside expanded editor and save
    await editorModal.getByTestId('text-editor-font-size-select').selectOption('24');
    await editorModal.getByTestId('text-editor-save-btn').click();
    await expect(editorModal).toBeHidden();

    const tableBlock = firstPage.locator('.markdown-body', { hasText: 'Resizable Note Updated!' }).first();
    await expect(tableBlock.locator('table')).toBeVisible();
    expect(await tableBlock.evaluate((el) => (el as HTMLElement).style.fontSize)).toBe('24px');

    // Switch to Text tool (clears Lasso selection overlay) and double-click to verify inline auto-grow
    await page.getByTestId('tool-text-btn').click();
    const tableBlockBox = await tableBlock.boundingBox();
    expect(tableBlockBox).not.toBeNull();
    await page.mouse.dblclick(
      tableBlockBox!.x + tableBlockBox!.width / 2,
      tableBlockBox!.y + 20
    );
    const grownTextarea = firstPage.getByTestId('live-markdown-editor').first();
    await expect(grownTextarea).toBeVisible();
    const grownBox = await grownTextarea.boundingBox();
    expect(grownBox).not.toBeNull();
    expect(grownBox!.height).toBeGreaterThan(110);

    // Click expand button from inline editing toolbar as well
    await firstPage.getByTestId('text-expand-editor-btn').last().click();
    await expect(page.getByTestId('text-editor-modal')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('text-editor-modal')).toBeHidden();

    expect(errors).toEqual([]);
  });

  test('geometric shapes tool draws dashed/filled oval and circle, and Zen mode hides chrome cleanly', async ({
    page,
  }) => {
    const errors = trackConsoleErrors(page);
    await seedEnglishLocale(page);

    await page.goto('/app/');
    await page.waitForSelector('header');
    await page.waitForSelector('canvas');

    const firstPage = page.locator('[id^="page-"]').first();
    const box = await firstPage.boundingBox();
    expect(box).not.toBeNull();

    // Select Shapes tool -> Oval preset -> enable dashed & fill -> drag to draw
    await page.getByTestId('tool-shape-btn').click();
    await expect(page.getByTestId('shape-preset-bar')).toBeVisible();
    await page.getByTestId('shape-preset-ellipse').click();
    await page.getByTestId('shape-dashed-toggle').click();
    await page.getByTestId('shape-fill-toggle').click();

    await page.mouse.move(box!.x + 120, box!.y + 180);
    await page.mouse.down();
    await page.mouse.move(box!.x + 280, box!.y + 260, { steps: 6 });
    await page.mouse.up();

    // Switch to Circle preset and draw another shape
    await page.getByTestId('shape-preset-circle').click();
    await page.mouse.move(box!.x + 320, box!.y + 180);
    await page.mouse.down();
    await page.mouse.move(box!.x + 410, box!.y + 270, { steps: 5 });
    await page.mouse.up();

    // Undo should be enabled after committing both shapes
    await expect(page.locator('button[title*="Undo" i]').first()).toBeEnabled();

    // Enter Zen handwriting mode -> header & sidebar hide, floating exit pill appears
    await page.getByTestId('topbar-zen-btn').click();
    await expect(page.getByTestId('zen-exit-pill')).toBeVisible();
    await expect(page.locator('header')).toBeHidden();
    await expect(page.locator('aside')).toBeHidden();
    await expect(page.getByTestId('toolbar-expand-btn')).toBeVisible();

    // Exit Zen mode cleanly
    await page.getByTestId('zen-exit-btn').click();
    await expect(page.locator('header')).toBeVisible();
    await expect(page.getByTestId('zen-exit-pill')).toBeHidden();

    expect(errors).toEqual([]);
  });

  test('visual regression: committed canvas renders ink in Light & Dark modes and clears cleanly on erase', async ({
    page,
  }) => {
    const errors = trackConsoleErrors(page);
    await seedEnglishLocale(page);

    await page.goto('/app/');
    await page.waitForSelector('header');
    await page.waitForSelector('canvas');

    const firstPage = page.locator('[id^="page-"]').first();
    const activeCanvas = firstPage.locator('canvas:not(.pointer-events-none)').first();
    const box = await activeCanvas.boundingBox();
    expect(box).not.toBeNull();

    const sampleCommittedRegion = async () =>
      firstPage.evaluate((el) => {
        const bgAndCommitted = Array.from(el.querySelectorAll('canvas.pointer-events-none'));
        const c = bgAndCommitted[1] as HTMLCanvasElement | undefined;
        if (!c || c.width === 0 || c.height === 0) {
          return { nonTransparentCount: 0, avgLum: -1 };
        }
        const ctx = c.getContext('2d');
        if (!ctx) return { nonTransparentCount: 0, avgLum: -1 };
        const rect = c.getBoundingClientRect();
        const sx = c.width / Math.max(1, rect.width);
        const sy = c.height / Math.max(1, rect.height);
        const rx = Math.max(0, Math.floor(130 * sx));
        const ry = Math.max(0, Math.floor(325 * sy));
        const rw = Math.max(1, Math.min(c.width - rx, Math.ceil(160 * sx)));
        const rh = Math.max(1, Math.min(c.height - ry, Math.ceil(30 * sy)));
        const data = ctx.getImageData(rx, ry, rw, rh).data;
        let nonTransparentCount = 0;
        let lumSum = 0;
        for (let i = 0; i < data.length; i += 4) {
          const a = data[i + 3];
          if (a > 120) {
            const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
            nonTransparentCount++;
            lumSum += lum;
          }
        }
        return {
          nonTransparentCount,
          avgLum: nonTransparentCount > 0 ? lumSum / nonTransparentCount : -1,
        };
      });

    const baseline = await sampleCommittedRegion();

    // Draw a bold horizontal dark stroke across y=340 relative to the canvas
    await page.getByTestId('tool-ballpoint-btn').click();
    await page.mouse.move(box!.x + 140, box!.y + 340);
    await page.mouse.down();
    await page.mouse.move(box!.x + 280, box!.y + 340, { steps: 10 });
    await page.mouse.up();

    // Verify ink pixels appear on committed canvas in Light mode (dark ink => low luminance)
    await expect
      .poll(
        async () => {
          const s = await sampleCommittedRegion();
          return s.nonTransparentCount > baseline.nonTransparentCount + 15 && s.avgLum < 120;
        },
        { timeout: 5_000 }
      )
      .toBe(true);

    // Switch to Charcoal Dark mode -> Smart Ink must adapt dark ink to light luminance (not stay invisible)
    const themeTrigger = page.locator('header button[title*="Theme" i]').first();
    await themeTrigger.click();
    await page.getByRole('button', { name: /Charcoal Dark/i }).first().click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    await expect
      .poll(
        async () => {
          const s = await sampleCommittedRegion();
          return s.nonTransparentCount > baseline.nonTransparentCount + 15 && s.avgLum > 140;
        },
        { timeout: 5_000 }
      )
      .toBe(true);

    // Erase across the stroke with the eraser tool -> ink pixels must return to baseline
    await page.getByTestId('tool-eraser-btn').click();
    await page.mouse.move(box!.x + 135, box!.y + 340);
    await page.mouse.down();
    await page.mouse.move(box!.x + 285, box!.y + 340, { steps: 12 });
    await page.mouse.up();

    await expect
      .poll(
        async () => {
          const s = await sampleCommittedRegion();
          return s.nonTransparentCount <= baseline.nonTransparentCount;
        },
        { timeout: 5_000 }
      )
      .toBe(true);

    expect(errors).toEqual([]);
  });

  test('audit verification: Trash modal opens without crash, GFM table pipe/focus works, and callout preserves custom title', async ({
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
    await page.waitForSelector('aside');
    await page.waitForSelector('header');
    await page.waitForSelector('canvas');

    // 1. Open Trash modal from Sidebar -> must NOT crash with React #185
    await page.getByTestId('sidebar-trash-btn').click();
    const trashDialog = page.getByRole('dialog');
    await expect(trashDialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(trashDialog).toHaveCount(0);

    const firstPage = page.locator('[id^="page-"]').first();
    const box = await firstPage.boundingBox();
    expect(box).not.toBeNull();

    // 2. Create a Text Block with a GFM table + custom-title Callout
    await page.getByTestId('tool-text-btn').click();
    await page.mouse.click(box!.x + 160, box!.y + 240);
    const cmContent = firstPage.locator('[data-testid="live-markdown-editor"] .cm-content').first();
    await expect(cmContent).toBeVisible();

    const initialMd = [
      '| Col A | Col B |',
      '| --- | --- |',
      '| Độc lập, không cần $\\sigma_1 = \\sigma_2$ | two |',
      '',
      '> [!TIP] Mẹo nhanh',
      '> Nội dung callout',
    ].join('\n');
    await cmContent.fill(initialMd);

    // Table stays rendered as Obsidian-style interactive grid immediately (even without moving cursor outside)
    const tableWidget = firstPage.locator('.cm-lp-table').first();
    await expect(tableWidget).toBeVisible();
    await expect(tableWidget.locator('thead th')).toHaveCount(2);

    // Clicking </> explicitly toggles raw Markdown editing, and moving cursor away restores visual table
    await tableWidget.getByRole('button', { name: '</>' }).click();
    await expect(firstPage.locator('.cm-lp-table')).toHaveCount(0);
    await expect(cmContent).toContainText('| --- | --- |');
    await page.keyboard.press('Control+End');
    await expect(tableWidget).toBeVisible();

    // Click first body cell containing LaTeX -> LaTeX stays rendered as KaTeX while editing untouched text (Obsidian-style)
    const firstBodyCell = tableWidget.locator('tbody tr').first().locator('td').nth(0);
    await firstBodyCell.click({ position: { x: 10, y: 12 } });
    const cellEditor = tableWidget.locator('.cm-lp-table-input .cm-content').first();
    await expect(cellEditor).toBeVisible();
    await expect(tableWidget.locator('.cm-lp-table-input .katex').first()).toBeVisible();

    // Replace cell content with pipe `a | b` + XSS payload
    await cellEditor.fill('a | b <img src=x onerror=alert(1)>');

    // Click second body cell ("two") directly while editing first cell -> focus must move to second cell's editor (not BODY)
    const secondBodyCell = tableWidget.locator('tbody tr').first().locator('td').nth(1);
    await secondBodyCell.click();
    const activeInput = firstPage.locator('.cm-lp-table .cm-lp-table-input .cm-content').first();
    await expect(activeInput).toBeVisible();
    await expect(activeInput).toBeFocused();
    await expect(activeInput).toContainText('two');

    // Table must still have exactly 2 columns (pipe did not split into 3 columns)
    await expect(firstPage.locator('.cm-lp-table thead th')).toHaveCount(2);
    await expect(firstPage.locator('.cm-lp-table tbody tr').first().locator('td')).toHaveCount(2);

    // Commit text block via Done button -> verify rendered table & callout custom title
    await firstPage.getByRole('button', { name: 'Done' }).click();
    const rendered = firstPage.locator('.markdown-body', { hasText: 'Col A' }).first();
    await expect(rendered).toBeVisible();
    await expect(rendered.locator('table thead th')).toHaveCount(2);
    await expect(rendered.locator('table tbody tr').first().locator('td')).toHaveCount(2);
    await expect(rendered.locator('.inkfolio-callout-title')).toHaveText('Mẹo nhanh');
    await expect(rendered.locator('.inkfolio-callout-body')).toContainText('Nội dung callout');

    expect(alertTriggered).toBe(false);
    expect(errors).toEqual([]);
  });

  test('Pomodoro timer controls and Active Recall flashcard review work end-to-end', async ({
    page,
  }) => {
    const errors = trackConsoleErrors(page);
    await seedEnglishLocale(page);
    await page.addInitScript(() => {
      try {
        localStorage.setItem('inkfolio:onboarding_done', '1');
      } catch {
        // Ignore storage failures
      }
    });

    await page.goto('/app/');
    await page.waitForSelector('header');
    await page.waitForSelector('canvas');

    // 1. Open grouped Study Hub -> PomodoroTimer: open popover, switch preset, set custom duration, start countdown, reset
    const studyBtn = page.getByTestId('topbar-study-btn');
    await studyBtn.click();
    const pomodoroBtn = page.getByTestId('pomodoro-btn');
    await pomodoroBtn.click();
    await expect(page.getByText('25:00')).toBeVisible();

    await page.getByRole('button', { name: 'Break 5m' }).click();
    await expect(page.getByText('05:00')).toBeVisible();

    const customInput = page.locator('input[type="number"][max="180"]');
    await customInput.fill('1');
    await page.getByRole('button', { name: 'Set', exact: true }).click();
    await expect(page.getByText('01:00')).toBeVisible();

    await page.getByRole('button', { name: 'Start', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
    await expect(pomodoroBtn).toContainText('00:59', { timeout: 3_000 });

    await page.getByTitle('Reset', { exact: true }).click();
    await expect(page.getByText('05:00')).toBeVisible();
    await pomodoroBtn.click();

    // 2. ActiveRecallModal: verify empty state when no study tapes exist
    const recallBtn = page.getByTestId('topbar-active-recall-btn');
    await recallBtn.click();
    const recallDialog = page.getByRole('dialog');
    await expect(recallDialog).toBeVisible();
    await expect(recallDialog.getByRole('button', { name: 'Anki (.apkg)' })).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(recallDialog).toHaveCount(0);

    // 3. Draw a Study Tape stroke on the canvas -> badge count appears -> review card in Active Recall
    const firstPage = page.locator('[id^="page-"]').first();
    const box = await firstPage.boundingBox();
    expect(box).not.toBeNull();

    await page.getByTestId('tool-tape-btn').click();
    await page.mouse.move(box!.x + 140, box!.y + 220);
    await page.mouse.down();
    await page.mouse.move(box!.x + 320, box!.y + 260, { steps: 6 });
    await page.mouse.up();

    await expect(studyBtn).toContainText('1');
    await studyBtn.click();
    await expect(recallBtn).toContainText('1');
    await recallBtn.click();
    await expect(recallDialog).toBeVisible();
    await expect(recallDialog.getByRole('button', { name: 'Anki (.apkg)' })).toBeEnabled();

    // Card image renders, then reveal and rate Good -> deck transitions to caught-up state
    await expect(recallDialog.locator('img[alt="Question"]')).toBeVisible({ timeout: 10_000 });
    await recallDialog.getByRole('button', { name: /Show answer/i }).click();
    await expect(recallDialog.locator('img[alt="Answer"]')).toBeVisible();
    await recallDialog.getByRole('button', { name: /\[3\]/ }).click();
    await expect(recallDialog.getByRole('button', { name: /Show answer/i })).toHaveCount(0);

    await page.keyboard.press('Escape');
    await expect(recallDialog).toHaveCount(0);

    expect(errors).toEqual([]);
  });

  test('Time-Synced Ink & Audio Replay scrubber, speed, ink toggle, and Alt+Click stroke seek work end-to-end', async ({
    page,
  }) => {
    const errors = trackConsoleErrors(page);
    await seedEnglishLocale(page);
    await page.addInitScript(() => {
      try {
        localStorage.setItem('inkfolio:onboarding_done', '1');
      } catch {
        // Ignore storage failures
      }
    });

    await page.goto('/app/');
    await page.waitForSelector('header');
    await page.waitForSelector('canvas');

    // Seed a valid 1-second silent PCM WAV asset + 30s AudioRecording + two time-synced strokes into IndexedDB
    await page.evaluate(async () => {
      // Build minimal 8-bit mono 8kHz 30-second silent WAV (44-byte header + 240,000 bytes silence)
      const sampleRate = 8000;
      const durationSec = 30;
      const dataSize = sampleRate * durationSec;
      const buf = new ArrayBuffer(44 + dataSize);
      const view = new DataView(buf);
      const writeStr = (off: number, s: string) => {
        for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
      };
      writeStr(0, 'RIFF');
      view.setUint32(4, 36 + dataSize, true);
      writeStr(8, 'WAVE');
      writeStr(12, 'fmt ');
      view.setUint32(16, 16, true);
      view.setUint16(20, 1, true);
      view.setUint16(22, 1, true);
      view.setUint32(24, sampleRate, true);
      view.setUint32(28, sampleRate, true);
      view.setUint16(32, 1, true);
      view.setUint16(34, 8, true);
      writeStr(36, 'data');
      view.setUint32(40, dataSize, true);
      new Uint8Array(buf, 44).fill(128);
      const wavBlob = new Blob([buf], { type: 'audio/wav' });

      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open('inkfolio-db');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      try {
        const startedAt = Date.now() - 60_000;
        const recId = 'rec-e2e-sync';
        const assetId = 'audio-e2e-sync';

        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction('assets', 'readwrite');
          tx.objectStore('assets').put({
            id: assetId,
            mimeType: 'audio/wav',
            name: 'Lecture Sync Test',
            blob: wavBlob,
            createdAt: startedAt,
          });
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });

        const notebooks = await new Promise<Array<Record<string, unknown>>>((resolve, reject) => {
          const tx = db.transaction('notebooks', 'readonly');
          const req = tx.objectStore('notebooks').getAll();
          req.onsuccess = () => resolve(req.result as Array<Record<string, unknown>>);
          req.onerror = () => reject(req.error);
        });
        const nb = notebooks[0];
        const pages = (nb.pages as Array<Record<string, unknown>>) ?? [];
        const p0 = pages[0];
        const existingStrokes = (p0.strokes as Array<Record<string, unknown>>) ?? [];
        p0.audioRecordings = [
          {
            id: recId,
            assetId,
            name: 'Lecture Sync Test',
            startedAt,
            durationMs: 30_000,
          },
        ];
        p0.strokes = [
          ...existingStrokes,
          {
            id: 'stroke-sync-1',
            tool: 'ballpoint',
            color: '#18181b',
            size: 4,
            opacity: 1,
            audioRecordingId: recId,
            audioOffsetMs: 2_000,
            points: [
              { x: 120, y: 180, pressure: 0.5, tiltX: 0, tiltY: 0, t: startedAt + 2_000 },
              { x: 240, y: 180, pressure: 0.5, tiltX: 0, tiltY: 0, t: startedAt + 2_400 },
            ],
            bbox: { minX: 116, minY: 176, maxX: 244, maxY: 184 },
          },
          {
            id: 'stroke-sync-2',
            tool: 'ballpoint',
            color: '#2563eb',
            size: 4,
            opacity: 1,
            audioRecordingId: recId,
            audioOffsetMs: 15_000,
            points: [
              { x: 120, y: 260, pressure: 0.5, tiltX: 0, tiltY: 0, t: startedAt + 15_000 },
              { x: 280, y: 260, pressure: 0.5, tiltX: 0, tiltY: 0, t: startedAt + 15_500 },
            ],
            bbox: { minX: 116, minY: 256, maxX: 284, maxY: 264 },
          },
        ];

        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction('notebooks', 'readwrite');
          tx.objectStore('notebooks').put(nb);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
      } finally {
        db.close();
      }
    });

    await page.reload();
    await page.waitForSelector('header');
    await page.waitForSelector('canvas');

    // Open grouped Study Hub -> play seeded recording -> floating AudioReplayBar opens
    const studyBtn = page.getByTestId('topbar-study-btn');
    await studyBtn.click();
    await page.getByRole('button', { name: /Lecture Sync Test/i }).click();

    const replayBar = page.getByTestId('audio-replay-bar');
    await expect(replayBar).toBeVisible();
    await expect(page.getByTestId('audio-replay-time')).toContainText('/ 00:30');

    // Cycle playback speed 1x -> 1.25x
    const speedBtn = page.getByTestId('audio-replay-speed');
    await expect(speedBtn).toHaveText('1x');
    await speedBtn.click();
    await expect(speedBtn).toHaveText('1.25x');

    // Toggle Ink Replay dimming mode
    const inkToggle = page.getByTestId('audio-replay-ink-toggle');
    await expect(inkToggle).toHaveAttribute('aria-pressed', 'true');
    await inkToggle.click();
    await expect(inkToggle).toHaveAttribute('aria-pressed', 'false');
    await inkToggle.click();
    await expect(inkToggle).toHaveAttribute('aria-pressed', 'true');

    // Forward 10s button advances time
    await page.getByTestId('audio-replay-fwd10').click();
    await expect(page.getByTestId('audio-replay-time')).toContainText('00:10 / 00:30');

    // Alt+Click directly on the second synced stroke (x=200, y=260, offset=15s) -> jumps to 00:15
    const firstPage = page.locator('[id^="page-"]').first();
    const box = await firstPage.boundingBox();
    expect(box).not.toBeNull();
    await page.keyboard.down('Alt');
    await page.mouse.click(box!.x + 200, box!.y + 260);
    await page.keyboard.up('Alt');
    await expect(page.getByTestId('audio-replay-time')).toContainText('00:15 / 00:30');

    // Close replay bar cleanly
    await page.getByTestId('audio-replay-close').click();
    await expect(replayBar).toHaveCount(0);

    expect(errors).toEqual([]);
  });

  test('Zoom Box magnified writing panel draws ink, auto-advances on right zone, and carriage-returns on newline', async ({
    page,
  }) => {
    const errors = trackConsoleErrors(page);
    await seedEnglishLocale(page);
    await page.addInitScript(() => {
      try {
        localStorage.setItem('inkfolio:onboarding_done', '1');
      } catch {
        // Ignore storage failures
      }
    });

    await page.goto('/app/');
    await page.waitForSelector('header');
    await page.waitForSelector('canvas');

    // Open Zoom Box from floating toolbar
    await page.getByTestId('toolbar-zoombox-btn').click();
    const panel = page.getByTestId('zoom-box-panel');
    const frame = page.getByTestId('zoom-box-frame');
    await expect(panel).toBeVisible();
    await expect(frame).toBeVisible();

    // Move Zoom Box to left side first so there is plenty of room to auto-advance right
    await page.getByTestId('zoom-box-left').click();
    await page.getByTestId('zoom-box-left').click();

    const frameBefore = await frame.boundingBox();
    expect(frameBefore).not.toBeNull();

    // Draw a stroke inside Zoom Box canvas entering the right-hand blue Auto-Advance zone (>72%)
    const zbCanvas = page.getByTestId('zoom-box-canvas');
    const zbBox = await zbCanvas.boundingBox();
    expect(zbBox).not.toBeNull();
    await page.mouse.move(zbBox!.x + zbBox!.width * 0.4, zbBox!.y + zbBox!.height * 0.5);
    await page.mouse.down();
    await page.mouse.move(zbBox!.x + zbBox!.width * 0.85, zbBox!.y + zbBox!.height * 0.5, {
      steps: 8,
    });
    await page.mouse.up();

    // Target frame must auto-advance right
    await expect
      .poll(async () => (await frame.boundingBox())?.x ?? 0, { timeout: 3_000 })
      .toBeGreaterThan(frameBefore!.x + 20);

    const frameAfterAdvance = await frame.boundingBox();
    expect(frameAfterAdvance).not.toBeNull();

    // Click Return (New Line) -> frame must move down to the next line
    await page.getByTestId('zoom-box-newline').click();
    await expect
      .poll(async () => (await frame.boundingBox())?.y ?? 0, { timeout: 3_000 })
      .toBeGreaterThan(frameAfterAdvance!.y + 10);

    // Close Zoom Box cleanly
    await page.getByTestId('zoom-box-close').click();
    await expect(panel).toHaveCount(0);
    await expect(frame).toHaveCount(0);

    expect(errors).toEqual([]);
  });

  test('Custom Stamps from Lasso saves, persists across reload, inserts, and deletes cleanly', async ({
    page,
  }) => {
    const errors = trackConsoleErrors(page);
    await seedEnglishLocale(page);
    await page.addInitScript(() => {
      try {
        localStorage.setItem('inkfolio:onboarding_done', '1');
      } catch {
        // Ignore storage failures
      }
    });
    await page.goto('/app/');
    await page.waitForSelector('header');
    await page.waitForSelector('canvas');

    // Open Stamps popover and insert a built-in stamp (which auto-selects its strokes in Lasso SelectionOverlay)
    await page.getByTestId('toolbar-stamps-btn').click();
    const popover = page.getByTestId('stamps-popover');
    await expect(popover).toBeVisible();
    await popover.locator('button').last().click();

    // Lasso SelectionOverlay must appear with the Save as Custom Stamp button
    const saveStampBtn = page.getByTestId('lasso-save-stamp-btn');
    await expect(saveStampBtn).toBeVisible();
    await saveStampBtn.click();

    const nameInput = page.getByTestId('lasso-stamp-name-input');
    await expect(nameInput).toBeVisible();
    await nameInput.fill('Mạch RC');
    await page.getByTestId('lasso-stamp-confirm-btn').click();

    // Open Stamps popover -> "Mạch RC" custom stamp must appear with SVG preview
    await page.getByTestId('toolbar-stamps-btn').click();
    const customItem = page.getByTestId('custom-stamp-item').filter({ hasText: 'Mạch RC' });
    await expect(customItem).toBeVisible();
    await expect(customItem.locator('svg path').first()).toBeVisible();

    // Click custom stamp to insert a copy onto the page
    await customItem.locator('button').first().click();
    await expect(popover).toHaveCount(0);
    await expect(page.getByTestId('lasso-save-stamp-btn')).toBeVisible();

    // Reload page -> custom stamp must persist in IndexedDB
    await page.reload();
    await page.waitForSelector('header');
    await page.waitForSelector('canvas');
    await page.getByTestId('toolbar-stamps-btn').click();
    const persistedItem = page.getByTestId('custom-stamp-item').filter({ hasText: 'Mạch RC' });
    await expect(persistedItem).toBeVisible();

    // Delete custom stamp cleanly
    await persistedItem.hover();
    await persistedItem.getByTestId('custom-stamp-delete-btn').click();
    await expect(persistedItem).toHaveCount(0);

    expect(errors).toEqual([]);
  });

  test('mobile touch UX enforces 44px touch targets, long-press context menu, and virtual keyboard inset', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 768, height: 1024 },
      hasTouch: true,
      isMobile: true,
      deviceScaleFactor: 2,
    });
    const page = await context.newPage();
    try {
      const errors = trackConsoleErrors(page);
      await seedEnglishLocale(page);
      await page.addInitScript(() => {
        try {
          localStorage.setItem('inkfolio:onboarding_done', '1');
        } catch {
          // Ignore storage failures
        }
      });

      await page.goto('/app/');
      await page.waitForSelector('header');
      await page.waitForSelector('canvas');

      // Coarse pointer media query must be active in mobile/tablet emulation
      const isCoarsePointer = await page.evaluate(
        () => window.matchMedia('(pointer: coarse)').matches
      );
      expect(isCoarsePointer).toBe(true);

      // Visible buttons in header and floating toolbar must meet >= 44px touch target
      const undersizedButtons = await page.evaluate(() => {
        const selectors = "header button, [role='toolbar'] button";
        const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>(selectors));
        return buttons
          .filter((btn) => {
            const rect = btn.getBoundingClientRect();
            const style = window.getComputedStyle(btn);
            return (
              rect.width > 0 &&
              rect.height > 0 &&
              style.visibility !== 'hidden' &&
              style.display !== 'none'
            );
          })
          .filter((btn) => {
            const rect = btn.getBoundingClientRect();
            return rect.width < 43.5 || rect.height < 43.5;
          })
          .map((btn) => ({
            title: btn.title || btn.getAttribute('aria-label') || btn.textContent?.trim() || 'btn',
            w: Math.round(btn.getBoundingClientRect().width),
            h: Math.round(btn.getBoundingClientRect().height),
          }));
      });
      expect(undersizedButtons).toEqual([]);

      // Canvas must suppress text selection on coarse-pointer devices
      const canvasUserSelect = await page.evaluate(() => {
        const canvas = document.querySelector('canvas');
        return canvas ? window.getComputedStyle(canvas).userSelect : '';
      });
      expect(canvasUserSelect).toBe('none');

      // Switch to Pan tool so single-finger touch interactions are handled by the pan/long-press path
      await page.getByTestId('tool-pan-btn').click();

      const activeCanvas = page.locator('[id^="page-"]').first().locator('canvas').last();
      const box = await activeCanvas.boundingBox();
      expect(box).not.toBeNull();
      const touchX = Math.round(box!.x + box!.width * 0.45);
      const touchY = Math.round(box!.y + box!.height * 0.35);

      // 1) Dragging > 10px during hold must cancel the long-press context menu
      await activeCanvas.evaluate(
        (el, coords) => {
          el.dispatchEvent(
            new PointerEvent('pointerdown', {
              bubbles: true,
              cancelable: true,
              pointerId: 101,
              pointerType: 'touch',
              isPrimary: true,
              button: 0,
              buttons: 1,
              clientX: coords.x,
              clientY: coords.y,
            })
          );
        },
        { x: touchX, y: touchY }
      );
      await page.waitForTimeout(150);
      await activeCanvas.evaluate(
        (el, coords) => {
          el.dispatchEvent(
            new PointerEvent('pointermove', {
              bubbles: true,
              cancelable: true,
              pointerId: 101,
              pointerType: 'touch',
              isPrimary: true,
              button: 0,
              buttons: 1,
              clientX: coords.x + 36,
              clientY: coords.y + 24,
            })
          );
        },
        { x: touchX, y: touchY }
      );
      await page.waitForTimeout(500);
      await activeCanvas.evaluate(
        (el, coords) => {
          el.dispatchEvent(
            new PointerEvent('pointerup', {
              bubbles: true,
              cancelable: true,
              pointerId: 101,
              pointerType: 'touch',
              isPrimary: true,
              button: 0,
              buttons: 0,
              clientX: coords.x + 36,
              clientY: coords.y + 24,
            })
          );
        },
        { x: touchX, y: touchY }
      );
      await expect(page.getByTestId('page-context-menu')).toHaveCount(0);

      // 2) Holding stationary for >= 520ms must open PageContextMenu with 44px touch targets
      await activeCanvas.evaluate(
        (el, coords) => {
          el.dispatchEvent(
            new PointerEvent('pointerdown', {
              bubbles: true,
              cancelable: true,
              pointerId: 102,
              pointerType: 'touch',
              isPrimary: true,
              button: 0,
              buttons: 1,
              clientX: coords.x,
              clientY: coords.y,
            })
          );
        },
        { x: touchX, y: touchY }
      );

      const contextMenu = page.getByTestId('page-context-menu');
      await expect(contextMenu).toBeVisible({ timeout: 2_000 });

      await activeCanvas.evaluate(
        (el, coords) => {
          el.dispatchEvent(
            new PointerEvent('pointerup', {
              bubbles: true,
              cancelable: true,
              pointerId: 102,
              pointerType: 'touch',
              isPrimary: true,
              button: 0,
              buttons: 0,
              clientX: coords.x,
              clientY: coords.y,
            })
          );
        },
        { x: touchX, y: touchY }
      );

      const undersizedMenuButtons = await contextMenu.evaluate((menuEl) => {
        const buttons = Array.from(menuEl.querySelectorAll<HTMLButtonElement>('button'));
        return buttons
          .filter((btn) => {
            const rect = btn.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0 && rect.height < 43.5;
          })
          .map((btn) => ({
            text: btn.textContent?.trim() || 'btn',
            h: Math.round(btn.getBoundingClientRect().height),
          }));
      });
      expect(undersizedMenuButtons).toEqual([]);

      // 3) Virtual keyboard inset CSS variable dynamically expands canvas bottom padding
      const paddingDelta = await page.evaluate(() => {
        const main = document.querySelector('main');
        const scrollHost = main?.querySelector<HTMLElement>('div[style*="inkfolio-kb-inset"]');
        if (!scrollHost) return -1;
        const before = Number.parseFloat(window.getComputedStyle(scrollHost).paddingBottom) || 0;
        document.documentElement.style.setProperty('--inkfolio-kb-inset', '300px');
        const after = Number.parseFloat(window.getComputedStyle(scrollHost).paddingBottom) || 0;
        document.documentElement.style.setProperty('--inkfolio-kb-inset', '0px');
        return Math.round(after - before);
      });
      expect(paddingDelta).toBe(300);

      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  });

  test('Wikilinks [[Notebook#Page]] render, navigate to target page, and appear in Backlinks panel', async ({
    page,
  }) => {
    const errors = trackConsoleErrors(page);
    await seedEnglishLocale(page);
    await page.addInitScript(() => {
      try {
        localStorage.setItem('inkfolio:onboarding_done', '1');
      } catch {
        // Ignore storage failures
      }
    });

    await page.goto('/app/');
    await page.waitForSelector('header');
    await page.waitForSelector('canvas');

    // Create a text block on page 1 linking to page 2 via [[Welcome Notebook — InkFolio#2]]
    const pageEl1 = page.locator('[id^="page-"]').first();
    const box1 = await pageEl1.boundingBox();
    expect(box1).not.toBeNull();

    await page.getByTestId('tool-text-btn').click();
    await page.mouse.click(box1!.x + 120, box1!.y + 260);
    const editor = pageEl1.locator('[data-testid="live-markdown-editor"] .cm-content').first();
    await expect(editor).toBeVisible();
    await editor.fill('See [[Welcome Notebook — InkFolio#2]] for details.');
    await page.mouse.click(box1!.x + 30, box1!.y + 30);

    // Wikilink pill must render and clicking it must switch active page to page 2
    const wikilink = pageEl1.locator('a.inkfolio-wikilink').first();
    await expect(wikilink).toBeVisible();
    await wikilink.click();

    // Open Outline / Backlinks panel and verify incoming backlink shows up on page 2
    await page.locator('header button[title*="Outline" i], header button[title*="TOC" i]').first().click();
    await page.getByTestId('outline-backlinks-tab').click();
    const backlinksPanel = page.getByTestId('backlinks-panel');
    await expect(backlinksPanel).toBeVisible();
    await expect(backlinksPanel).toContainText('Welcome Notebook — InkFolio');
    await expect(backlinksPanel).toContainText('p.1');

    expect(errors).toEqual([]);
  });

  test('Realtime Collab read-only link enforces view-only mode and Presenter mode broadcasts', async ({
    browser,
  }) => {
    const context = await browser.newContext();
    const hostPage = await context.newPage();
    const viewerPage = await context.newPage();
    try {
      const hostErrors = trackConsoleErrors(hostPage);
      const viewerErrors = trackConsoleErrors(viewerPage);
      await seedEnglishLocale(hostPage);
      await seedEnglishLocale(viewerPage);

      await hostPage.goto('/app/');
      await hostPage.waitForSelector('header');
      await hostPage.waitForSelector('canvas');

      // Start collab session on host, copy read-only URL, and enable Presenter mode
      await hostPage.getByTestId('topbar-collab-btn').click();
      await hostPage.getByTestId('collab-start-btn').click();
      const roInput = hostPage.getByTestId('collab-readonly-url');
      await expect(roInput).toBeVisible();
      const roUrl = await roInput.inputValue();
      expect(roUrl).toContain('#collab=');
      expect(roUrl).toContain('role=view');

      await hostPage.getByTestId('collab-present-btn').click();
      await hostPage.keyboard.press('Escape');

      // Open read-only link in viewer tab
      await viewerPage.goto(roUrl);
      await viewerPage.waitForSelector('header');
      await viewerPage.waitForSelector('canvas');

      // Viewer must see read-only notice inside Collab modal and must not have Presenter button
      await viewerPage.getByTestId('topbar-collab-btn').click();
      await expect(viewerPage.getByTestId('collab-readonly-notice')).toBeVisible();
      await expect(viewerPage.getByTestId('collab-present-btn')).toHaveCount(0);
      await viewerPage.keyboard.press('Escape');

      // Attempt to draw on viewer canvas -> Undo must remain disabled (read-only blocks strokes)
      const viewerPageEl = viewerPage.locator('[id^="page-"]').first();
      const vBox = await viewerPageEl.boundingBox();
      expect(vBox).not.toBeNull();
      await viewerPage.mouse.move(vBox!.x + 120, vBox!.y + 200);
      await viewerPage.mouse.down();
      await viewerPage.mouse.move(vBox!.x + 240, vBox!.y + 240, { steps: 5 });
      await viewerPage.mouse.up();
      await expect(viewerPage.getByRole('button', { name: 'Undo' })).toBeDisabled();

      expect(hostErrors).toEqual([]);
      expect(viewerErrors).toEqual([]);
    } finally {
      await context.close();
    }
  });
});
