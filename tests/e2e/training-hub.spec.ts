import { test, expect } from '@playwright/test';

const media = ['searcher', 'researcher', 'designer-easy', 'designer-pro', 'collector'];

test('training hub preserves overview and offers five playable mobile-friendly tutorials', async ({ page }) => {
  await page.route('https://www.youtube-nocookie.com/**', route => route.abort());
  await page.goto('/#trainer');
  await expect(page.getByText('Training Hub', { exact: true })).toBeVisible();
  await expect(page.locator('.train__card')).toHaveCount(6);
  await expect(page.locator('.train__video iframe')).toHaveAttribute('src', /xxosyO_ZHQc/);
  const videos = page.locator('.train__video video');
  await expect(videos).toHaveCount(5);
  const mediaUrls = await videos.evaluateAll(elements =>
    elements.map(video => video.querySelector('source')?.getAttribute('src')),
  );
  expect(mediaUrls).toEqual(media.map(name => '/training/' + name + '.mp4'));
  for (const [i, name] of media.entries()) {
    const video = videos.nth(i);
    await expect(video).toHaveAttribute('controls', '');
    await expect(video).toHaveAttribute('playsinline', '');
    await expect(video).toHaveAttribute('preload', 'none');
    await expect(video).toHaveAttribute('poster', '/training/' + name + '.svg');
    await expect(video).toHaveAttribute('aria-label', /.+/);
    const file = await page.request.get('/training/' + name + '.mp4', {
      headers: { Range: 'bytes=0-1023' },
    });
    expect([200, 206]).toContain(file.status());
    expect(file.headers()['content-type']).toContain('video/mp4');
    expect((await file.body()).length).toBeGreaterThan(16);
    const poster = await page.request.get('/training/' + name + '.svg');
    expect(poster.ok()).toBeTruthy();
  }
  // Ensure native player can decode the video on the tested engine.
  const first = await videos.first().evaluate(async element => {
    const video = element as HTMLVideoElement;
    video.muted = true;
    video.preload = 'metadata';
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('media metadata timeout')), 12000);
      video.addEventListener('loadedmetadata', () => { clearTimeout(timeout); resolve(); }, { once: true });
      video.addEventListener('error', () => { clearTimeout(timeout); reject(new Error('media error ' + video.error?.code)); }, { once: true });
      video.load();
    });
    return { duration: video.duration, w: video.videoWidth, h: video.videoHeight };
  });
  expect(first.duration).toBeGreaterThan(200);
  expect(first.w).toBeGreaterThan(0);
  expect(first.h).toBeGreaterThan(0);

  // No horizontal overflow on narrow mobile or desktop view.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  await page.getByRole('button', { name: 'FR', exact: true }).click();
  await expect(page.getByText('Centre de formation', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: /relier la recherche publiée/ })).toBeVisible();
  await expect(page.locator('.train__video video')).toHaveCount(5);
});
