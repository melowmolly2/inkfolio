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
});
