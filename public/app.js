const form = document.querySelector('#run-form');
const error = document.querySelector('#form-error');
const status = document.querySelector('#status');
const title = document.querySelector('#run-title');
const summary = document.querySelector('#summary');
const findings = document.querySelector('#findings');
const comparisons = document.querySelector('#comparisons');
const overlays = document.querySelector('#wording-overlay');
const scorePanel = document.querySelector('#score-panel');
const visualPanel = document.querySelector('#visual-panel');
const issuesPanel = document.querySelector('#issues-panel');
const visualCanvas = document.querySelector('#visual-canvas');
const issueList = document.querySelector('#issue-list');
const inspector = document.querySelector('#issue-inspector');
const severityFilter = document.querySelector('#severity-filter');
const categoryFilter = document.querySelector('#category-filter');
const opacityControl = document.querySelector('#opacity-control');
const opacity = document.querySelector('#overlay-opacity');
const businessFields = document.querySelector('#business-fields');
const requiredFields = document.querySelector('#required-fields');
const addRequiredField = document.querySelector('#add-required-field');
const businessReport = document.querySelector('#business-report');
const copyStatus = document.querySelector('#copy-status');
let timer, currentRun, selectedIssueId, visualView = 'side';

function escapeHtml(value) { const div = document.createElement('div'); div.textContent = value ?? ''; return div.innerHTML; }
function artifact(run, type) { return run.artifacts?.find(item => item.type === type); }
function setArtifactLink(id, url, label) {
  const old = document.querySelector(`#${id}`), element = document.createElement(url ? 'a' : 'span');
  element.id = id; element.className = `artifact${url ? '' : ' unavailable'}`; element.textContent = label;
  if (url) { element.href = url; element.target = '_blank'; element.rel = 'noopener noreferrer'; }
  old.replaceWith(element);
}
function sentence(value) { return value.replace(/([A-Z])/g, ' $1').replace(/^./, letter => letter.toUpperCase()); }

function renderScores(run) {
  scorePanel.hidden = !run.scores;
  if (!run.scores) return;
  document.querySelector('#overall-score').textContent = `${run.scores.overall}%`;
  document.querySelector('#score-confidence').textContent = `${run.scores.averageMatchConfidence}% average match confidence`;
  document.querySelector('#category-scores').innerHTML = Object.entries(run.scores.categories).map(([name, value]) => `<div class="score-item"><div><span>${escapeHtml(sentence(name))}</span><b>${value}%</b></div><meter min="0" max="100" value="${value}">${value}%</meter></div>`).join('');
  document.querySelector('#score-method').textContent = `${run.scores.calculation.method} Weights: ${Object.entries(run.scores.calculation.weights).map(([key, value]) => `${key} ${Math.round(value * 100)}%`).join(', ')}.`;
}

function renderVisual(run) {
  const style = run.testType === 'style-spacing';
  const figma = artifact(run, 'figma-normalized') || (!style && artifact(run, 'figma-reference'));
  const website = artifact(run, 'screenshot');
  const diff = artifact(run, 'difference-map');
  visualPanel.hidden = !figma || !website;
  if (!figma || !website) return;
  opacityControl.hidden = visualView !== 'overlay';
  document.querySelectorAll('[data-view]').forEach(button => {
    button.classList.toggle('active', button.dataset.view === visualView);
    button.hidden = style && button.dataset.view === 'diff';
  });
  if (visualView === 'side') visualCanvas.innerHTML = `<div class="side-view"><figure class="comparison-image"><img src="${figma.url}" alt="Figma reference"><figcaption>Figma</figcaption></figure><figure class="comparison-image"><img src="${website.url}" alt="Website capture"><figcaption>Website</figcaption></figure></div>`;
  if (visualView === 'overlay') visualCanvas.innerHTML = `<div class="overlay-view"><img src="${figma.url}" alt="Figma reference"><img id="website-overlay-image" src="${website.url}" alt="Website overlay" style="opacity:${Number(opacity.value) / 100}"></div>`;
  if (visualView === 'diff') visualCanvas.innerHTML = diff ? `<div class="diff-view"><img src="${diff.url}" alt="Perceptual difference map"></div>` : '<p class="empty">Difference map unavailable.</p>';
}

function issueLocation(issue, run) {
  const image = artifact(run, 'screenshot');
  const region = issue.websiteRegion;
  if (!image || !region || !run.viewport) return '';
  const left = 100 * region.x / run.viewport.width, top = 100 * region.y / run.viewport.height;
  const width = 100 * region.width / run.viewport.width, height = 100 * region.height / run.viewport.height;
  return `<div class="issue-location inspection-image"><img src="${image.url}" alt="Issue location on website"><span style="left:${left}%;top:${top}%;width:${width}%;height:${height}%"></span></div>`;
}
function displayValue(value) {
  if (value === undefined) return '—';
  if (typeof value === 'object' && value !== null) return JSON.stringify(value);
  return String(value);
}
function measurementTable(issue) {
  const expected = issue.expected || {}, actual = issue.actual || {}, differences = issue.delta || {};
  const keys = [...new Set([...Object.keys(expected), ...Object.keys(actual), ...Object.keys(differences)])];
  return `<div class="measure-table-wrap"><table class="measure-table"><thead><tr><th>Property</th><th>Figma</th><th>Website</th><th>Delta</th></tr></thead><tbody>${keys.map(key => `<tr><th>${escapeHtml(sentence(key))}</th><td>${escapeHtml(displayValue(expected[key]))}</td><td>${escapeHtml(displayValue(actual[key]))}</td><td>${escapeHtml(displayValue(differences[key]))}</td></tr>`).join('')}</tbody></table></div>`;
}
function spacingGuide(issue) {
  if (issue.category !== 'spacing') return '';
  const entry = Object.entries(issue.delta || {}).find(([, value]) => Number.isFinite(value) && value !== 0);
  if (!entry) return '';
  const [property, difference] = entry;
  const expected = Number(issue.expected?.[property]), actual = Number(issue.actual?.[property]);
  if (!Number.isFinite(expected) || !Number.isFinite(actual)) return '';
  const maximum = Math.max(Math.abs(expected), Math.abs(actual), 1);
  const expectedWidth = Math.max(4, Math.abs(expected) / maximum * 100);
  const actualWidth = Math.max(4, Math.abs(actual) / maximum * 100);
  return `<div class="spacing-guide"><h5>${escapeHtml(sentence(property))} measurement</h5>
    <div class="guide-row"><span>Figma</span><i><b style="width:${expectedWidth}%"></b></i><strong>${expected}px</strong></div>
    <div class="guide-row actual"><span>Website</span><i><b style="width:${actualWidth}%"></b></i><strong>${actual}px</strong></div>
    <p>Difference: <b>${difference > 0 ? '+' : ''}${difference}px</b></p></div>`;
}
function renderInspector(issue, run) {
  if (!issue) { inspector.innerHTML = '<p class="empty">Select an issue to inspect its measurements.</p>'; return; }
  inspector.innerHTML = `<h4>${escapeHtml(issue.title)}</h4><p class="confidence">${issue.confidence}% match confidence · ${escapeHtml(issue.status || 'confirmed')} · ${escapeHtml(issue.category)} · ${escapeHtml(issue.severity)}</p>
    <div class="fact-group"><h5>Measured fact</h5><p>${escapeHtml(issue.measured)}</p></div>${spacingGuide(issue)}
    <div class="fact-group"><h5>Expected, actual, and delta</h5>${measurementTable(issue)}</div>
    <div class="fact-group"><h5>Likely cause <small>inference</small></h5><p>${escapeHtml(issue.likelyCause)}</p></div>
    <div class="fact-group"><h5>Suggested investigation</h5><p>${escapeHtml(issue.investigation)}</p></div>${issueLocation(issue, run)}`;
}
function renderIssues(run) {
  const issues = run.issues || [];
  issuesPanel.hidden = !run.scores;
  if (!run.scores) return;
  const categories = [...new Set(issues.map(issue => issue.category))].sort();
  const selectedCategory = categoryFilter.value;
  categoryFilter.innerHTML = '<option value="all">All categories</option>' + categories.map(category => `<option value="${category}">${escapeHtml(sentence(category))}</option>`).join('');
  if (categories.includes(selectedCategory)) categoryFilter.value = selectedCategory;
  const filtered = issues.filter(issue => (severityFilter.value === 'all' || issue.severity === severityFilter.value) && (categoryFilter.value === 'all' || issue.category === categoryFilter.value));
  const counts = issues.reduce((result, issue) => ({ ...result, [issue.severity]: (result[issue.severity] || 0) + 1 }), {});
  document.querySelector('#issue-total').textContent = `${issues.length} issue${issues.length === 1 ? '' : 's'} · ${counts.critical || 0} critical · ${counts.major || 0} major · ${counts.minor || 0} minor`;
  issueList.innerHTML = filtered.map(issue => `<button class="issue-card ${issue.severity}${selectedIssueId === issue.id ? ' selected' : ''}" data-issue="${issue.id}"><div><strong>${escapeHtml(issue.title)}</strong><span class="pill">${escapeHtml(issue.status === 'needs-review' ? 'needs review' : issue.severity)}</span></div><p>${escapeHtml(issue.measured)} · ${issue.confidence}% confidence</p></button>`).join('') || '<p class="empty">No issues match these filters.</p>';
  issueList.querySelectorAll('[data-issue]').forEach(button => button.addEventListener('click', () => { selectedIssueId = button.dataset.issue; renderIssues(run); }));
  renderInspector(issues.find(issue => issue.id === selectedIssueId) || filtered[0], run);
}

function wordingLocationId(label) {
  return `wording-location-${label}`;
}

function wordingReference(row, marked) {
  if (!/^W[1-9]\d*$/.test(row.label)) return '—';
  const image = marked.find(item => item.locations?.[row.label]);
  const source = image?.type === 'figma-wording-overlay' ? 'Figma' : 'website';
  const badge = `<span class="wording-label">${row.label}</span>`;
  return image
    ? `<a class="wording-jump" href="#${wordingLocationId(row.label)}" aria-label="Show ${row.label} on the ${source} screenshot">${badge}</a>`
    : `${badge}<span class="wording-location-unavailable">Location unavailable</span>`;
}

function comparisonOverlay(item) {
  const locations = Object.entries(item.locations || {}).map(([label, { left, top }]) =>
    `<span id="${wordingLocationId(label)}" class="wording-location" tabindex="-1" role="img" aria-label="Wording finding ${label}" style="left:${left}%;top:${top}%"></span>`
  ).join('');
  const dimensions = locations ? ` width="${item.width}" height="${item.height}"` : '';
  return `<figure class="overlay"><div class="wording-image"><img src="${item.url}" alt="${escapeHtml(item.label)}"${dimensions}>${locations}</div><figcaption>${escapeHtml(item.label)}${locations ? ` <a class="artifact" href="${item.url}" download>Download annotated screenshot</a>` : ''}</figcaption></figure>`;
}

function wordingDiff(expected, actual) {
  const tokenize = value => value.match(/\s+|[\p{L}\p{N}\p{M}]+(?:['’][\p{L}\p{N}\p{M}]+)*|[^\s]/gu) || [];
  const left = tokenize(expected);
  const right = tokenize(actual);
  const highlighted = value => value ? `<mark>${escapeHtml(value)}</mark>` : '';
  if ((left.length + 1) * (right.length + 1) > 160000) return [highlighted(expected), highlighted(actual)];
  const matches = left.map(() => false);
  const otherMatches = right.map(() => false);
  const lengths = Array.from({ length: left.length + 1 }, () => new Uint16Array(right.length + 1));
  for (let i = left.length - 1; i >= 0; i -= 1) {
    for (let j = right.length - 1; j >= 0; j -= 1) {
      lengths[i][j] = left[i] === right[j] ? lengths[i + 1][j + 1] + 1 : Math.max(lengths[i + 1][j], lengths[i][j + 1]);
    }
  }
  let i = 0, j = 0;
  while (i < left.length && j < right.length) {
    if (left[i] === right[j]) {
      matches[i++] = true;
      otherMatches[j++] = true;
    } else if (lengths[i + 1][j] >= lengths[i][j + 1]) i += 1;
    else j += 1;
  }
  const render = (tokens, matched) => tokens.map((token, index) =>
    matched[index] || !token.trim() ? escapeHtml(token) : highlighted(token)
  ).join('');
  return [render(left, matches), render(right, otherMatches)];
}

function comparisonRow(row, wording, marked) {
  const [figma, website] = wording && row.kind === 'changed'
    ? wordingDiff(row.figma, row.website)
    : [escapeHtml(row.figma), escapeHtml(row.website)];
  const copy = wording && /^W[1-9]\d*$/.test(row.label)
    ? `<button type="button" class="copy-finding" data-copy="${row.label}" aria-label="Copy finding ${row.label}">Copy finding</button>` : '';
  return `<tr>${wording ? `<td>${wordingReference(row, marked)}</td>` : ''}<td>${escapeHtml(row.issue || row.kind)}</td><td>${figma}</td><td>${website}</td>${wording ? `<td>${copy}</td>` : ''}</tr>`;
}

function renderLegacy(run) {
  const designQA = run.testType === 'design-qa';
  const wording = run.testType === 'wording';
  const marked = run.artifacts.filter(item => ['wording-overlay', 'figma-wording-overlay', 'style-spacing-overlay'].includes(item.type));
  findings.innerHTML = designQA ? '' : run.findings.map(finding => `<article class="finding ${finding.severity}"><div><h3>${escapeHtml(finding.title)}</h3><span class="severity">${escapeHtml(finding.severity)}</span></div><p>${escapeHtml(finding.description || '')}</p></article>`).join('');
  comparisons.hidden = designQA;
  comparisons.innerHTML = designQA ? '' : (run.comparisons || []).map(section => `<details class="comparison-section" open><summary>${escapeHtml(section.label)} · ${section.rows.length}</summary><table><thead><tr>${wording ? '<th scope="col">Screenshot</th>' : ''}<th scope="col">Type</th><th scope="col">Figma</th><th scope="col">Website</th>${wording ? '<th scope="col">Actions</th>' : ''}</tr></thead><tbody>${section.rows.map(row => comparisonRow(row, wording, marked)).join('')}</tbody></table></details>`).join('');
  overlays.innerHTML = designQA ? '' : marked.map(comparisonOverlay).join('');
}

comparisons.addEventListener('click', event => {
  const link = event.target.closest('.wording-jump');
  if (!link || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  const location = document.getElementById(link.hash.slice(1));
  if (!location) return;
  event.preventDefault();
  location.focus({ preventScroll: true });
  location.scrollIntoView({ block: 'center' });
});

comparisons.addEventListener('click', async event => {
  const button = event.target.closest('[data-copy]');
  if (!button || !currentRun) return;
  const run = currentRun;
  const section = run.comparisons.find(item => item.rows.some(row => row.label === button.dataset.copy));
  const row = section.rows.find(item => item.label === button.dataset.copy);
  const screenshot = run.artifacts.find(item => item.locations?.[row.label]);
  const text = [
    `Wording finding ${row.label} · ${row.kind}`, `Section: ${section.label}`,
    `Website: ${run.resolvedUrl || run.url}`, `Figma: ${run.figmaUrl}`,
    `Viewport: ${run.viewport.width} × ${run.viewport.height}`,
    `Expected: ${row.figma || '(no copy expected)'}`, `Actual: ${row.website || '(copy missing)'}`,
    screenshot ? `Screenshot: ${screenshot.label}. Attach ${screenshot.url.split('/').pop()} and look for ${row.label}.` : 'Screenshot location unavailable.'
  ].join('\n');
  try {
    await navigator.clipboard.writeText(text);
    if (currentRun === run) {
      copyStatus.hidden = false;
      copyStatus.textContent = `Copied finding ${row.label}.`;
    }
  } catch {
    if (currentRun !== run) return;
    document.querySelector('#copy-fallback textarea').value = text;
    document.querySelector('#copy-fallback').showModal();
    document.querySelector('#copy-fallback textarea').select();
  }
});

function renderBusinessRule(run) {
  const rule = run.businessRule;
  businessReport.hidden = !rule;
  if (!rule) return;
  businessReport.innerHTML = `<h3>${escapeHtml(rule.title)}</h3><p>Button: <code>${escapeHtml(rule.button)}</code></p><div class="comparison-section"><table>
    <thead><tr><th>Step</th><th>Expected</th><th>Actual</th><th>Result</th></tr></thead>
    <tbody>${rule.steps.map(step => `<tr><th scope="row">${escapeHtml(step.label)}</th><td>${escapeHtml(step.expected)}</td>
    <td>${escapeHtml(step.actual)}${step.error ? `<details><summary>Step error</summary><pre>${escapeHtml(step.error)}</pre></details>` : ''}</td>
    <td><span class="badge ${step.status}">${escapeHtml(step.status)}</span>
    ${step.screenshot ? `<a class="artifact" href="${step.screenshot}" target="_blank" rel="noopener noreferrer">Failure screenshot</a>` : ''}</td></tr>`).join('')}</tbody></table></div>`;
}

function render(run) {
  if (currentRun?.id !== run.id) {
    visualView = run.testType === 'style-spacing' ? 'overlay' : 'side';
    copyStatus.hidden = true;
  }
  currentRun = run;
  status.textContent = run.status; status.className = `badge ${run.status}`; title.textContent = run.url;
  const issueCount = run.issues?.length || (run.comparisons || []).reduce((count, section) => count + section.rows.length, 0);
  const businessSummary = run.businessRule ? `${run.businessRule.steps.filter(step => step.status === 'passed').length} of ${run.businessRule.steps.length} business rule steps passed` : 'Business rule could not complete';
  summary.textContent = run.status === 'queued' ? 'Waiting to start…' : run.status === 'running' ? (run.testType === 'business' ? 'Checking button state…' : 'Comparing Figma with the website…') : run.error ? `Run error: ${run.error}` : run.testType === 'business' ? businessSummary : run.scores ? `${run.scores.overall}% overall alignment · ${issueCount} issue${issueCount === 1 ? '' : 's'} · ${run.matches?.length || 0} matched elements` : `${issueCount} difference${issueCount === 1 ? '' : 's'}`;
  renderScores(run); renderVisual(run); renderIssues(run); renderLegacy(run); renderBusinessRule(run);
  setArtifactLink('current-render-link', artifact(run, 'screenshot')?.url, 'Website capture');
  setArtifactLink('figma-reference-link', artifact(run, 'figma-reference')?.url || run.figmaUrl, 'Figma reference');
  document.querySelector('#figma-reference-link').hidden = run.testType === 'business';
}

async function poll(id) {
  const run = await fetch(`/api/runs/${id}`).then(response => response.json()); render(run);
  if (['queued', 'running'].includes(run.status)) timer = setTimeout(() => poll(id), 800);
}
const viewportPresets = { desktop: { width: 1440, height: 900 }, tablet: { width: 768, height: 1024 }, mobile: { width: 390, height: 844 } };
const toleranceProfiles = {
  strict: { positionPx: 2, sizePx: 2, sizePercent: 0.02, spacingPx: 1, colorDistance: 10 },
  balanced: {}, relaxed: { positionPx: 8, sizePx: 8, sizePercent: 0.06, spacingPx: 4, colorDistance: 30 }
};
function updateRequiredFieldControls() {
  addRequiredField.disabled = requiredFields.children.length >= 10;
  for (const button of requiredFields.querySelectorAll('.remove-required-field')) {
    button.hidden = requiredFields.children.length <= 1;
  }
}
function appendRequiredField() {
  const row = document.querySelector('#required-field-template').content.firstElementChild.cloneNode(true);
  row.querySelector('.remove-required-field').addEventListener('click', () => {
    row.remove();
    updateRequiredFieldControls();
    addRequiredField.focus();
  });
  requiredFields.append(row);
  updateRequiredFieldControls();
  return row;
}
appendRequiredField();
addRequiredField.addEventListener('click', () => appendRequiredField().querySelector('input').focus());
form.viewportPreset.addEventListener('change', () => { document.querySelector('.viewport-fields').hidden = form.viewportPreset.value !== 'custom'; });
form.testType.addEventListener('change', () => {
  const business = form.testType.value === 'business';
  businessFields.hidden = businessFields.disabled = !business;
  form.querySelectorAll('[data-design-field]').forEach(field => {
    field.hidden = business;
    field.querySelector('input, select').disabled = business;
  });
  const figmaOption = form.viewportPreset.querySelector('[value="figma"]');
  figmaOption.disabled = figmaOption.hidden = business;
  if (business && form.viewportPreset.value === 'figma') form.viewportPreset.value = 'desktop';
  document.querySelector('#run-action').textContent = business ? 'Check business rule' : 'Compare design and website';
});
form.testType.dispatchEvent(new Event('change'));
form.addEventListener('submit', async event => {
  event.preventDefault(); clearTimeout(timer); error.textContent = ''; selectedIssueId = undefined;
  const data = new FormData(form), preset = data.get('viewportPreset');
  const viewport = preset === 'figma' ? undefined : preset === 'custom' ? { width: Number(data.get('viewportWidth')), height: Number(data.get('viewportHeight')) } : viewportPresets[preset];
  const payload = {
    testType: data.get('testType'), url: data.get('url'), figmaUrl: data.get('figmaUrl') || undefined,
    figmaToken: data.get('figmaToken') || undefined, dismissSelector: data.get('dismissSelector') || undefined,
    includeHeaderFooter: data.has('includeHeaderFooter'), viewport, thresholds: toleranceProfiles[data.get('tolerance')]
  };
  try {
    if (payload.testType === 'business') {
      const values = data.getAll('fieldValue');
      const fields = data.getAll('fieldSelector').map((selector, index) => ({ selector, value: values[index] }));
      payload.businessRule = { button: data.get('businessButton'), fields };
    }
    const response = await fetch('/api/runs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
    const run = await response.json(); if (!response.ok) throw new Error(run.error); render(run); poll(run.id);
  } catch (exception) { error.textContent = exception.message; }
});
document.querySelectorAll('[data-view]').forEach(button => button.addEventListener('click', () => { visualView = button.dataset.view; if (currentRun) renderVisual(currentRun); }));
opacity.addEventListener('input', () => { const image = document.querySelector('#website-overlay-image'); if (image) image.style.opacity = Number(opacity.value) / 100; opacityControl.querySelector('output').textContent = `${opacity.value}%`; });
severityFilter.addEventListener('change', () => currentRun && renderIssues(currentRun));
categoryFilter.addEventListener('change', () => currentRun && renderIssues(currentRun));
