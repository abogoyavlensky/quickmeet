// The microphone check: the lobby's level bar, and what the page does with
// a microphone that is on and delivers nothing but zeros. No test has the
// real fault (Safari on a Mac); fakeMic feeds the page such a track.
import { test, expect } from '@playwright/test';
import { newRoom, openLobby, fakeMic } from './helpers.js';

const levelOf = page => page.evaluate(() => Number(document.getElementById('mic-level').style.getPropertyValue('--level')));
const asksOf = page => page.evaluate(() => window.fakeMic.asks);
const silence = page => page.evaluate(() => window.fakeMic.silence());

test.describe('the lobby', () => {
  let contexts;
  test.beforeEach(() => { contexts = []; });
  test.afterEach(async () => { await Promise.all(contexts.map(c => c.close())); });

  test('the level follows the microphone', async ({ browser, page }) => {
    const roomUrl = await newRoom(page);
    const { page: alice } = await openLobby(browser, contexts, roomUrl, 'alice', { init: fakeMic() });
    await expect(alice.locator('#mic-level')).toBeVisible();
    await expect.poll(() => levelOf(alice)).toBeGreaterThan(0.5);
    await silence(alice);
    await expect.poll(() => levelOf(alice)).toBe(0);
    await expect(alice.locator('#mic-level')).toBeVisible();
  });

  test('there is no level while the microphone is off', async ({ browser, page }) => {
    const roomUrl = await newRoom(page);
    const { page: alice } = await openLobby(browser, contexts, roomUrl, 'alice', { init: fakeMic() });
    await expect(alice.locator('#mic-level')).toBeVisible();
    await alice.click('#mic-preview');
    await expect(alice.locator('#mic-level')).toBeHidden();
    await alice.click('#mic-preview');
    await expect(alice.locator('#mic-level')).toBeVisible();
  });

  test('a dead microphone is restarted once, and nothing is said', async ({ browser, page }) => {
    const roomUrl = await newRoom(page);
    const { page: alice } = await openLobby(browser, contexts, roomUrl, 'alice', { init: fakeMic({ dead: 1 }) });
    const device = await alice.locator('#mic-select').inputValue();
    await expect.poll(() => asksOf(alice)).toBe(2);
    await expect.poll(() => levelOf(alice)).toBeGreaterThan(0.5);
    await expect(alice.locator('#mic-silent')).toBeHidden();
    await expect(alice.locator('#mic-select')).toHaveValue(device);
    await alice.waitForTimeout(6000);
    expect(await asksOf(alice)).toBe(2);
    await expect(alice.locator('#mic-silent')).toBeHidden();
  });

  test('one that stays dead is reported until another is picked', async ({ browser, page }) => {
    const roomUrl = await newRoom(page);
    const { page: alice } = await openLobby(browser, contexts, roomUrl, 'alice', { init: fakeMic({ dead: 2 }) });
    await expect(alice.locator('#mic-silent')).toBeVisible({ timeout: 20_000 });
    await expect(alice.locator('#mic-silent')).toHaveText('No sound from your microphone. Check it or pick another one.');
    expect(await asksOf(alice)).toBe(2);
    await alice.waitForTimeout(6000);
    expect(await asksOf(alice), 'no second restart').toBe(2);
    await expect(alice.locator('#mic-silent')).toBeVisible();

    const last = await alice.locator('#mic-select option').last().getAttribute('value');
    await alice.selectOption('#mic-select', last);
    await expect(alice.locator('#mic-silent')).toBeHidden();
    await expect.poll(() => levelOf(alice)).toBeGreaterThan(0.5);
    expect(await asksOf(alice)).toBe(3);
  });

  test('a microphone that is off is left alone', async ({ browser, page }) => {
    const roomUrl = await newRoom(page);
    const { page: alice } = await openLobby(browser, contexts, roomUrl, 'alice', { init: fakeMic({ dead: 1 }) });
    await alice.click('#mic-preview');
    await alice.waitForTimeout(7000);
    expect(await asksOf(alice)).toBe(1);
    await expect(alice.locator('#mic-silent')).toBeHidden();
  });

  test('a working microphone is left alone', async ({ browser, page }) => {
    const roomUrl = await newRoom(page);
    const { page: alice } = await openLobby(browser, contexts, roomUrl, 'alice', { init: fakeMic() });
    await expect.poll(() => levelOf(alice)).toBeGreaterThan(0.5);
    await alice.waitForTimeout(7000);
    expect(await asksOf(alice)).toBe(1);
    await expect(alice.locator('#mic-silent')).toBeHidden();
  });
});
