import { expect, test } from '@playwright/test';

test('shows imported components as read-only placeholders without loading their package', async ({
  page,
}) => {
  await page.goto('/');
  const requests: string[] = [];
  page.on('request', (req) => {
    if (req.url().includes('venue-map')) requests.push(req.url());
  });
  await page
    .locator('input[type=file]')
    .setInputFiles('examples/react-libraries/src/features/venue/Venue.ui.tsx');
  const preview = page.frameLocator('iframe[title="Styled Srijika UI preview"]');
  const label = preview.getByText('IndoorMap · @example/venue-map', { exact: true });
  await expect(label).toBeVisible();
  await label.click();
  const inspector = page.getByRole('region', { name: 'Library preview' });
  await expect(inspector).toContainText('Read-only library preview');
  await expect(page.getByLabel('Srijika TSX source')).toHaveValue(/<IndoorMap mapRef=/);
  expect(requests).toEqual([]);
  if (process.env['SRIJIKA_CAPTURE_LIBRARY_PREVIEW'] === '1')
    await page.screenshot({
      path: 'docs/images/react-library-preview.png',
      animations: 'disabled',
    });
});
