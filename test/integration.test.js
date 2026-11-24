import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';
import { PNG } from 'pngjs';

const pixel = (image, x, y) => [...image.data.subarray((y * image.width + x) * 4, (y * image.width + x) * 4 + 4)];

test('run uses Figma dimensions and reports phrases by section', async () => {
  const port = 34000 + Math.floor(Math.random() * 10000);
  const base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, ['--import', './test/mock-figma.mjs', 'server.js'], {
    cwd: process.cwd(), env: { ...process.env, PORT: String(port), FIGMA_TOKEN: 'test-token' }, stdio: 'ignore'
  });
  let browser;
  try {
    let ready = false;
    for (let attempt = 0; attempt < 50; attempt += 1) {
      try { ready = (await fetch(`${base}/api/health`)).ok; if (ready) break; } catch { /* Starting. */ }
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.equal(ready, true, 'server should start');
    const response = await fetch(`${base}/api/runs`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ testType: 'wording', includeHeaderFooter: false, url: `${base}/fixture.html`, figmaUrl: 'https://www.figma.com/design/test?node-id=1-2' })
    });
    assert.equal(response.status, 202);
    let run = await response.json();
    for (let attempt = 0; attempt < 100 && ['queued', 'running'].includes(run.status); attempt += 1) {
      await new Promise(resolve => setTimeout(resolve, 100));
      run = await fetch(`${base}/api/runs/${run.id}`).then(result => result.json());
    }
    assert.equal(run.status, 'failed');
    assert.equal(run.testType, 'wording');
    assert.equal(run.includeHeaderFooter, false);
    assert.deepEqual(run.viewport, { width: 500, height: 700 });
    assert.deepEqual(run.comparisons.flatMap(section => section.rows.map(row => row.kind)).sort(), ['added', 'changed', 'missing']);
    const wordingRows = run.comparisons.flatMap(section => section.rows);
    assert.deepEqual(wordingRows.map(row => row.label), ['W1', 'W2', 'W3']);
    const markedArtifact = type => run.artifacts.find(artifact => artifact.type === type);
    assert.deepEqual(Object.keys(markedArtifact('wording-overlay').locations), wordingRows.filter(row => row.kind !== 'missing').map(row => row.label));
    assert.deepEqual(Object.keys(markedArtifact('figma-wording-overlay').locations), wordingRows.filter(row => row.kind === 'missing').map(row => row.label));
    assert.doesNotMatch(JSON.stringify(run.comparisons), /header text|footer text/i);
    assert.ok(run.artifacts.some(artifact => artifact.type === 'screenshot'));
    assert.ok(run.artifacts.some(artifact => artifact.type === 'figma-reference'));
    assert.ok(run.artifacts.some(artifact => artifact.type === 'wording-overlay'));
    assert.ok(run.artifacts.some(artifact => artifact.type === 'figma-wording-overlay'));

    const artifactImage = async type => {
      const url = run.artifacts.find(artifact => artifact.type === type).url;
      return PNG.sync.read(Buffer.from(await fetch(`${base}${url}`).then(result => result.arrayBuffer())));
    };
    const [current, websiteOverlay, figmaOverlay] = await Promise.all([
      artifactImage('screenshot'), artifactImage('wording-overlay'), artifactImage('figma-wording-overlay')
    ]);
    for (const [type, image] of [['wording-overlay', websiteOverlay], ['figma-wording-overlay', figmaOverlay]]) {
      for (const [label, location] of Object.entries(markedArtifact(type).locations)) {
        const x = Math.floor(location.left * image.width / 100);
        const y = Math.floor(location.top * image.height / 100);
        const badgePixels = Array.from({ length: 20 }, (_, column) => pixel(image, x - 10 + column, y));
        assert.ok(badgePixels.some(([r, g, b]) => r === 165 && g === 29 && b === 37), `${label} should have a red badge background`);
        assert.ok(badgePixels.some(([r, g, b]) => r === 255 && g === 255 && b === 255), `${label} should have white lettering inside the badge`);
      }
    }
    assert.deepEqual(pixel(figmaOverlay, 20, 230), [239, 49, 49, 255], 'Figma-only text should be outlined on the reference');
    assert.deepEqual(websiteOverlay.data.subarray(0, 60 * websiteOverlay.width * 4), current.data.subarray(0, 60 * current.width * 4), 'header should remain unmarked');
    assert.deepEqual(websiteOverlay.data.subarray(600 * websiteOverlay.width * 4), current.data.subarray(600 * current.width * 4), 'footer should remain unmarked');

    browser = await chromium.launch({ headless: true });
    const fixturePage = await browser.newPage({ viewport: { width: 500, height: 700 } });
    await fixturePage.goto(`${base}/fixture.html`);
    const addedRegion = await fixturePage.locator('#website-only').evaluate(element => {
      const range = document.createRange();
      range.selectNodeContents(element);
      const rect = range.getBoundingClientRect();
      return { x: Math.round(rect.x), y: Math.round(rect.y) };
    });
    assert.deepEqual(pixel(websiteOverlay, addedRegion.x, addedRegion.y), [239, 49, 49, 255], 'website-only text should be outlined');
    await fixturePage.close();
    const page = await browser.newPage({ permissions: ['clipboard-read', 'clipboard-write'] });
    await page.goto(base);
    assert.equal(await page.locator('.viewport-fields').isVisible(), false);
    assert.equal(await page.locator('#score-panel').isVisible(), false);
    assert.equal(await page.locator('select[name=testType]').inputValue(), 'design-qa');
    await page.locator('select[name=testType]').selectOption('wording');
    assert.equal(await page.locator('input[name=includeHeaderFooter]').isChecked(), true);
    await page.locator('input[name=includeHeaderFooter]').uncheck();
    await page.locator('input[name=url]').fill(`${base}/fixture.html`);
    await page.locator('input[name=figmaUrl]').fill('https://www.figma.com/design/test?node-id=1-2');
    await page.locator('button.primary-action').click();
    await page.waitForFunction(() => ['failed', 'passed', 'error'].includes(document.querySelector('#status').textContent));
    assert.equal(await page.locator('.comparison-section tbody tr').count(), 3);
    assert.equal(await page.locator('#wording-overlay figure').count(), 2);
    const changed = wordingRows.find(row => row.kind === 'changed');
    assert.deepEqual(await page.locator('#comparisons mark').allTextContents(), ['now']);
    await page.getByRole('button', { name: `Copy finding ${changed.label}` }).click();
    await page.waitForFunction(() => document.querySelector('#copy-status').textContent.startsWith('Copied finding'));
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    assert.match(copied, /Expected: Continue now\r?\nActual: Continue\r?\nScreenshot:/);
    assert.match(copied, /Viewport: 500 × 700/);
    assert.equal(await page.locator('#wording-overlay a[download]').count(), 2);
    for (const row of wordingRows) {
      const source = row.kind === 'missing' ? 'Figma' : 'website';
      const jump = page.getByRole('link', { name: `Show ${row.label} on the ${source} screenshot` });
      assert.equal(await jump.textContent(), row.label);
      await jump.press('Enter');
      assert.equal(await page.locator(':focus').getAttribute('id'), `wording-location-${row.label}`);
      assert.equal(await page.locator(':focus').evaluate(element => {
        const { top, bottom } = element.getBoundingClientRect();
        return top >= 0 && bottom <= window.innerHeight;
      }), true);
    }
    assert.match(await page.locator('#current-render-link').getAttribute('href'), /current\.png$/);
    assert.match(await page.locator('#figma-reference-link').getAttribute('href'), /figma-reference\.png$/);
    await page.locator('input[name=includeHeaderFooter]').check();
    await page.locator('button.primary-action').click();
    await page.waitForFunction(() => ['failed', 'passed', 'error'].includes(document.querySelector('#status').textContent));
    await page.waitForFunction(() => document.querySelector('#comparisons').textContent.includes('header text'));
    assert.match(await page.locator('#comparisons').textContent(), /header text/i);
    assert.match(await page.locator('#comparisons').textContent(), /footer text/i);
  } finally {
    if (browser) await browser.close();
    server.kill();
  }
});

test('style/spacing and business rules report results with browser evidence', async () => {
  const port = 34000 + Math.floor(Math.random() * 10000);
  const base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, ['--import', './test/mock-figma.mjs', 'server.js'], {
    cwd: process.cwd(), env: { ...process.env, PORT: String(port), FIGMA_TOKEN: 'test-token' }, stdio: 'ignore'
  });
  let browser;
  const payload = (suffix = '', includeHeaderFooter) => ({
    testType: 'style-spacing', url: `${base}/style-fixture.html${suffix}`,
    figmaUrl: 'https://www.figma.com/design/test?node-id=2-3',
    ...(includeHeaderFooter === undefined ? {} : { includeHeaderFooter })
  });
  const runRequest = async body => {
    const response = await fetch(`${base}/api/runs`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal(response.status, 202);
    let run = await response.json();
    for (let attempt = 0; attempt < 100 && ['queued', 'running'].includes(run.status); attempt += 1) {
      await new Promise(resolve => setTimeout(resolve, 100));
      run = await fetch(`${base}/api/runs/${run.id}`).then(result => result.json());
    }
    return run;
  };
  try {
    let ready = false;
    for (let attempt = 0; attempt < 50; attempt += 1) {
      try { ready = (await fetch(`${base}/api/health`)).ok; if (ready) break; } catch { /* Starting. */ }
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.equal(ready, true, 'server should start');

    const pass = await runRequest(payload());
    assert.equal(pass.testType, 'style-spacing');
    assert.equal(pass.includeHeaderFooter, true);
    assert.equal(pass.status, 'passed', JSON.stringify(pass.findings));
    assert.deepEqual(pass.comparisons, []);

    const fail = await runRequest(payload('?spacingMismatch=1'));
    assert.equal(fail.status, 'failed');
    assert.ok(fail.comparisons.some(section => section.label === 'Spacing tokens'));
    assert.match(JSON.stringify(fail.comparisons), /spacing\/lg/);
    assert.match(JSON.stringify(fail.comparisons), /--spacing-xl/);
    assert.doesNotMatch(JSON.stringify(fail.comparisons), /vertical position|horizontal position/);
    assert.ok(fail.findings.some(finding => finding.category === 'style-spacing'));
    assert.ok(fail.artifacts.some(artifact => artifact.type === 'style-spacing-overlay'));
    assert.ok(!fail.artifacts.some(artifact => artifact.type === 'wording-overlay'));

    const excluded = await runRequest(payload('?headerFooterMismatch=1', false));
    assert.equal(excluded.status, 'passed', JSON.stringify(excluded.findings));
    const included = await runRequest(payload('?headerFooterMismatch=1', true));
    assert.equal(included.status, 'failed');
    assert.match(JSON.stringify(included.comparisons), /header/);
    assert.match(JSON.stringify(included.comparisons), /footer/);

    const designQA = await runRequest({ ...payload('?spacingMismatch=1'), testType: 'design-qa' });
    assert.equal(designQA.status, 'failed');
    assert.ok(designQA.scores.overall < 100);
    assert.ok(designQA.issues.some(issue => issue.category === 'spacing'));
    assert.ok(designQA.matches.every(match => Number.isFinite(match.confidence)));
    assert.ok(designQA.artifacts.some(artifact => artifact.type === 'comparison-overlay'));
    assert.ok(designQA.artifacts.some(artifact => artifact.type === 'difference-map'));

    const both = await fetch(`${base}/api/runs`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...payload(), testType: ['wording', 'style-spacing'] })
    });
    assert.equal(both.status, 400);
    assert.match((await both.json()).error, /exactly one test type/);

    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    await page.goto(base);
    await page.locator('select[name=testType]').selectOption('style-spacing');
    await page.locator('input[name=url]').fill(`${base}/style-fixture.html`);
    await page.locator('input[name=figmaUrl]').fill('https://www.figma.com/design/test?node-id=2-3');
    await page.locator('button.primary-action').click();
    await page.waitForFunction(() => ['failed', 'passed', 'error'].includes(document.querySelector('#status').textContent));
    assert.equal(await page.locator('#status').textContent(), 'passed');
    assert.equal(await page.locator('[data-view=overlay]').evaluate(button => button.classList.contains('active')), true);
    assert.match(await page.locator('.overlay-view img').first().getAttribute('src'), /figma-normalized\.png$/);
    await page.locator('#overlay-opacity').fill('75');
    assert.equal(await page.locator('#website-overlay-image').evaluate(image => image.style.opacity), '0.75');

    await page.locator('select[name=testType]').selectOption('design-qa');
    await page.locator('input[name=url]').fill(`${base}/style-fixture.html?spacingMismatch=1`);
    const responsePromise = page.waitForResponse(response => response.url().endsWith('/api/runs') && response.request().method() === 'POST');
    await page.locator('button.primary-action').click();
    await responsePromise;
    await page.waitForFunction(() => document.querySelector('#status').textContent === 'failed');
    assert.equal(await page.locator('#score-panel').isVisible(), true);
    assert.match(await page.locator('#overall-score').textContent(), /%/);
    assert.ok(await page.locator('.issue-card').count() >= 1);
    assert.match(await page.locator('#issue-list').textContent(), /gap: \+20px/);
    assert.equal(await page.locator('.spacing-guide').count(), 1);
    assert.match(await page.locator('.measure-table').textContent(), /Figma.*Website.*Delta/s);
    await page.locator('[data-view=overlay]').click();
    assert.equal(await page.locator('#website-overlay-image').count(), 1);
    await page.locator('[data-view=diff]').click();
    assert.equal(await page.locator('.diff-view img').count(), 1);

    const selector = page.locator('select[name=testType]');
    await selector.selectOption('business');
    assert.equal(await page.locator('input[name=figmaUrl]').isVisible(), false);
    await page.locator('input[name=url]').fill(`${base}/fixture.html?businessRule=1`);
    await page.locator('input[name=businessButton]').fill('#continue');
    const fields = [
      { selector: '#email', value: 'qa@example.com' },
      { selector: '#customer-name', value: 'Test Customer' }
    ];
    await page.getByRole('button', { name: 'Add required field' }).click();
    for (const [index, field] of fields.entries()) {
      await page.getByLabel('Required field selector').nth(index).fill(field.selector);
      await page.getByLabel('Valid test value').nth(index).fill(field.value);
    }
    await page.getByRole('button', { name: 'Check business rule' }).click();
    await page.locator('#business-report').waitFor();
    await page.waitForFunction(() => document.querySelector('#status').textContent === 'passed');
    assert.equal(await page.locator('#business-report tbody tr').count(), 3);
    assert.equal(await page.locator('#visual-panel').isVisible(), false);
    assert.match(await page.locator('#summary').textContent(), /3 of 3 business rule steps passed/);

    const failedRule = await runRequest({
      testType: 'business', url: `${base}/fixture.html`,
      businessRule: { button: '#continue', fields: [fields[0]] }
    });
    assert.equal(failedRule.status, 'failed');
    assert.equal(failedRule.figmaUrl, undefined);
    const [filled, blank] = failedRule.businessRule.steps;
    assert.equal(filled.status, 'passed');
    assert.equal(blank.expected, 'Disabled');
    assert.equal(blank.actual, 'Enabled');
    assert.equal(blank.status, 'failed');
    assert.equal((await fetch(`${base}${blank.screenshot}`)).status, 200);

    const invalidRule = await fetch(`${base}/api/runs`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ testType: 'business', url: `${base}/fixture.html` })
    });
    assert.equal(invalidRule.status, 400);
  } finally {
    if (browser) await browser.close();
    server.kill();
  }
});
