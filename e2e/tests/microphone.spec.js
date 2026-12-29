// The microphone check: the lobby's level bar, and what the page does with
// a microphone that is on and delivers nothing but zeros. No test has the
// real fault (Safari on a Mac); fakeMic feeds the page such a track.
import { test, expect } from '@playwright/test';
import { newRoom, openLobby, fakeMic } from './helpers.js';

const levelOf = page => page.evaluate(() => Number(document.getElementById('mic-level').style.getPropertyValue('--level')));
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
});
