import { join } from 'node:path';
import { Browser, expect, Page, test } from '@playwright/test';
import jsQR from 'jsqr';
import { PNG } from 'pngjs';

const base = () => process.env.E2E_BASE_URL!;
const admin = () => ({ username: process.env.E2E_ADMIN_USERNAME!, password: process.env.E2E_ADMIN_PASSWORD! });

/** Saves a screenshot when E2E_SCREENSHOTS names a folder (for pull requests). */
async function shot(page: Page, name: string) {
  const dir = process.env.E2E_SCREENSHOTS;
  if (!dir) return;
  await page.waitForTimeout(600); // let fades and images settle
  await page.screenshot({ path: join(dir, `${test.info().project.name}-${name}.png`) });
}

async function signIn(page: Page) {
  await page.goto(`${base()}/login`);
  await expect(page.getByLabel('Server')).toHaveValue(base());
  await page.getByLabel('Username').fill(admin().username);
  await page.getByLabel('Password', { exact: true }).fill(admin().password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).not.toHaveURL(/\/login/);
}

/** Decodes the QR code from a real screenshot of the screen. */
async function readQr(page: Page, not?: string): Promise<string> {
  const qr = page.getByTestId('pairing-qr');
  let text = '';
  await expect
    .poll(async () => {
      // The code may be replaced under our feet: try again.
      const image = await qr.screenshot().catch(() => null);
      if (!image) return '';
      const png = PNG.sync.read(image);
      text = jsQR(new Uint8ClampedArray(png.data.buffer, png.data.byteOffset, png.data.length), png.width, png.height)?.data ?? '';
      return text && text !== not ? text : '';
    })
    .toMatch(/\/pair#user=/);
  return text;
}

/** A second device: a fresh browser with the same screen as this project. */
async function newDevice(browser: Browser): Promise<Page> {
  const { viewport, isMobile, hasTouch, deviceScaleFactor, userAgent } = test.info().project.use;
  const context = await browser.newContext({ viewport, isMobile, hasTouch, deviceScaleFactor, userAgent });
  return context.newPage();
}

/** Opens a pairing link up to the confirmation screen. */
async function openLink(page: Page, link: string) {
  await page.goto(link);
  const inBrowser = page.getByRole('button', { name: 'Continue in this browser' });
  if (test.info().project.use.isMobile) {
    await expect(inBrowser).toBeVisible();
    await shot(page, 'pair-choose');
    await inBrowser.click();
  }
  await expect(page.getByText('Sign in to Immerle?')).toBeVisible();
}

test('sign in a phone with a QR code', async ({ page, browser }) => {
  let link = '';

  await test.step('the avatar menu opens the QR code', async () => {
    await signIn(page);
    await page.getByRole('button', { name: 'Account menu' }).filter({ visible: true }).first().click();
    await expect(page.getByText('Sign in a phone')).toBeVisible();
    await shot(page, 'menu');
    await page.getByText('Sign in a phone').click();
    link = await readQr(page);
    expect(link.startsWith(`${base()}/pair#user=${admin().username}&code=`)).toBe(true);
    await shot(page, 'qr');
  });

  const phone = await newDevice(browser);

  await test.step('opening the link or cancelling uses up nothing', async () => {
    await openLink(phone, link);
    await expect(phone.getByTestId('pair-server')).toHaveText(base());
    await expect(phone.getByTestId('pair-account')).toHaveText(admin().username);
    // http:// outside the local network.
    await expect(phone.getByText(/not encrypted/)).toBeVisible();
    expect(phone.url()).not.toContain('code=');
    await shot(phone, 'pair-confirm');
    await phone.getByRole('button', { name: 'Cancel' }).click();
    await expect(phone).toHaveURL(/\/login/);
  });

  await test.step('Sign in signs the second browser in, the first one sees it', async () => {
    await openLink(phone, link);
    await phone.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(phone).not.toHaveURL(/\/(pair|login)/);
    await expect(page.getByTestId('pair-result')).toContainText('is signed in');
    await expect(page.getByRole('button', { name: 'Not you? Sign it out' })).toBeVisible();
    await shot(page, 'signed-in');
    const devices = await page.context().newPage();
    await devices.goto(`${base()}/devices`);
    await expect(devices.getByRole('button', { name: 'Sign in a phone' })).toBeVisible();
    await expect(devices.getByText('Online').nth(1)).toBeVisible(); // this browser and the new one
    await shot(devices, 'devices');
    await devices.close();
  });

  await test.step('Not you? Sign it out signs the second browser out', async () => {
    const token = await phone.evaluate(() => JSON.parse(localStorage.getItem('immerle.credentials.v1') ?? '{}').apiToken as string);
    // From the page: only the browser maps immerle.test to this machine.
    const me = () =>
      phone.evaluate(async (t) => (await fetch('/api/v1/me', { headers: { Authorization: `Bearer ${t}` } })).status, token);
    expect(await me()).toBe(200);
    await page.getByRole('button', { name: 'Not you? Sign it out' }).click();
    await expect(page.getByTestId('pair-result')).toContainText('was signed out');
    await shot(page, 'signed-out');
    expect(await me()).toBe(401);
  });

  await test.step('a used link is refused', async () => {
    const other = await newDevice(browser);
    await openLink(other, link);
    await other.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(other.getByText('This code no longer works', { exact: false })).toBeVisible();
    await shot(other, 'pair-refused');
    await other.context().close();
  });

  await test.step('the code rotates by itself and the previous one still works', async () => {
    const qrPage = await page.context().newPage();
    await qrPage.clock.install();
    await qrPage.goto(`${base()}/pair-device`);
    const first = await readQr(qrPage);
    await qrPage.clock.fastForward('02:01');
    const second = await readQr(qrPage, first);
    expect(second).not.toBe(first);
    const late = await newDevice(browser);
    await openLink(late, first);
    await late.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(late).not.toHaveURL(/\/(pair|login)/);
    await expect(qrPage.getByTestId('pair-result')).toContainText('is signed in');
    await late.context().close();
  });

  await test.step('Settings lists the entry', async () => {
    await page.goto(`${base()}/settings`);
    const entry = page.getByText('Show a QR code to sign in on your phone');
    await entry.scrollIntoViewIfNeeded();
    await expect(entry).toBeVisible();
    await shot(page, 'settings');
  });

  await phone.context().close();
});
