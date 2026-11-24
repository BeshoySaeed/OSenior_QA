import { setTimeout } from 'node:timers/promises';
import path from 'node:path';
import { toFinding } from './run-shared.js';

const ruleTitle = 'Button requires all configured fields';
const isSelector = value => typeof value === 'string' && value.trim().length > 0;

export function parseBusinessRule(rule) {
  if (!isSelector(rule?.button) || !Array.isArray(rule.fields) || rule.fields.length < 1 || rule.fields.length > 10) {
    throw new Error('Provide a button selector and between 1 and 10 required fields.');
  }
  if (rule.fields.some(field => !isSelector(field?.selector) || typeof field.value !== 'string' || !field.value.trim())) {
    throw new Error('Every required field needs a selector and a non-empty valid test value.');
  }
  const fields = rule.fields.map(field => ({ selector: field.selector.trim(), value: field.value }));
  if (new Set(fields.map(field => field.selector)).size !== fields.length) {
    throw new Error('Use a different selector for each required field.');
  }
  return { button: rule.button.trim(), fields };
}

export async function runBusinessRule(page, rule, run, runDir) {
  const button = page.locator(rule.button);
  const steps = [];
  run.businessRule = { title: ruleTitle, button: rule.button, steps };
  const scenarios = [
    { label: 'Fill all required fields', empty: undefined, disabled: false },
    ...rule.fields.map(field => ({ label: `Leave ${field.selector} blank`, empty: field.selector, disabled: true }))
  ];
  for (const scenario of scenarios) {
    const expected = scenario.disabled ? 'Disabled' : 'Enabled';
    const step = { label: scenario.label, expected, actual: 'Unavailable', status: 'failed' };
    steps.push(step);
    try {
      for (const field of rule.fields) {
        await page.locator(field.selector).fill(field.selector === scenario.empty ? '' : field.value, { timeout: 3000 });
      }
      await button.waitFor({ state: 'visible', timeout: 3000 });
      const deadline = Date.now() + 2000;
      let disabled = await button.isDisabled({ timeout: 1000 });
      while (disabled !== scenario.disabled && Date.now() < deadline) {
        await setTimeout(100);
        disabled = await button.isDisabled({ timeout: 1000 });
      }
      step.actual = disabled ? 'Disabled' : 'Enabled';
      if (disabled === scenario.disabled) {
        step.status = 'passed';
        continue;
      }
    } catch (error) {
      step.error = error.message;
    }
    run.findings.push(toFinding('business', 'high', scenario.label, `Expected ${expected.toLowerCase()}. Observed ${step.actual.toLowerCase()}.`));
    const fileName = `business-rule-step-${steps.length}.png`;
    try {
      await page.screenshot({ path: path.join(runDir, fileName), fullPage: true, timeout: 3000 });
      step.screenshot = `/artifacts/${run.id}/${fileName}`;
      run.artifacts.push({ type: 'business-rule-failure', label: scenario.label, url: step.screenshot });
    } catch (error) {
      step.screenshotError = error.message;
    }
  }
}
