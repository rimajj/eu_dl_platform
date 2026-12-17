import { test, expect, type Page } from '@playwright/test';

// Ablauf im Feld: anmelden (online) → Daten laden → Netz weg → App neu laden (kommt aus dem Service Worker)
// → Bauer + Einwilligung mit Unterschrift + Parzelle per GPS-Ablaufen erfassen → Netz zurück → Synchronisation
// → Daten liegen auf dem Server (über die API geprüft).

async function login(page: Page) {
  await page.goto('/');
  await page.getByLabel('Correo o celular').fill('tecnico@demo.coop');
  await page.getByLabel('Contraseña').fill('demo-chacra-2026');
  await page.getByRole('button', { name: 'Ingresar', exact: true }).click();
  await expect(page.getByTestId('syncbar')).toBeVisible();
}

async function waitSynced(page: Page) {
  await expect(page.getByTestId('pending-count')).toHaveText(/^0 /, { timeout: 30_000 });
  await expect.poll(async () => page.evaluate(async () => {
    const dbs = await indexedDB.databases(); return dbs.some((d) => d.name === 'chacra');
  })).toBe(true);
}

test('offline capture syncs after reconnect', async ({ page, context, request }) => {
  await page.clock.install(); // Zeit für die simulierte Gehgeschwindigkeit vorspulen
  await login(page);
  await page.getByRole('button', { name: /Sincronizar ahora/ }).click();
  await page.goto('/farmers');
  await expect(page.getByTestId('farmer-list').locator('li')).toHaveCount(60, { timeout: 30_000 });
  // Service Worker muss die Seite kontrollieren, bevor wir offline gehen
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.reload();
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);

  // ---- offline ----
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByTestId('syncbar')).toContainText('Sin conexión');
  await expect(page.getByTestId('farmer-list').locator('li')).toHaveCount(60);

  // Neuer Bauer
  await page.getByRole('button', { name: /Nuevo productor/ }).click();
  const form = page.getByTestId('farmer-form');
  await form.getByLabel('Nombres').fill('Prueba E2E');
  await form.getByLabel('Apellidos').fill('SINTETICO OFFLINE');
  await form.getByLabel('DNI').fill('SINT9999');
  await form.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByRole('heading', { name: /Prueba E2E SINTETICO OFFLINE/ })).toBeVisible();

  // Einwilligung mit Unterschrift
  await page.getByRole('button', { name: /Registrar consentimiento/ }).click();
  const sig = page.getByTestId('signature');
  const box = (await sig.boundingBox())!;
  // Strich als Pointer-Events (Touch-Gerät)
  const ev = (type: string, x: number, y: number) => sig.dispatchEvent(type, { clientX: box.x + x, clientY: box.y + y, pointerId: 1, pointerType: 'touch', isPrimary: true, bubbles: true });
  await ev('pointerdown', 20, 40);
  for (let i = 1; i <= 10; i++) await ev('pointermove', 20 + i * 20, 40 + (i % 2) * 30);
  await ev('pointerup', 220, 40);
  await expect(page.getByTestId('consent-form').getByText('✓')).toBeVisible();
  await page.getByTestId('consent-form').getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByTestId('consents').locator('li')).toHaveCount(3);

  // Parzelle: Grenze ablaufen (simuliertes GPS, Quadrat ~100 m × 100 m ≈ 1 ha)
  await page.getByRole('link', { name: /Nueva parcela/ }).click();
  await page.getByTestId('gps-start').click();
  const lat0 = -10.735, lon0 = -75.255, d = 0.0009; // ≈ 100 m
  const corners = [[0, 0], [0, 1], [1, 1], [1, 0], [0, 0]];
  for (let c = 0; c < corners.length - 1; c++) {
    for (let s = 0; s < 8; s++) {
      const f = s / 8;
      const la = lat0 + d * (corners[c][0] + (corners[c + 1][0] - corners[c][0]) * f);
      const lo = lon0 + d * (corners[c][1] + (corners[c + 1][1] - corners[c][1]) * f);
      await page.clock.fastForward(8000); // ≈ 1,4 m/s Gehgeschwindigkeit
      await context.setGeolocation({ latitude: la, longitude: lo, accuracy: 4 });
      await page.waitForTimeout(120);
    }
  }
  await page.clock.fastForward(8000);
  await context.setGeolocation({ latitude: lat0, longitude: lon0, accuracy: 4 });
  await page.waitForTimeout(200);
  await page.getByTestId('gps-stop').click();
  const areaText = await page.getByTestId('area').textContent();
  const area = parseFloat(areaText!);
  expect(area).toBeGreaterThan(0.7);
  expect(area).toBeLessThan(1.3);
  await page.getByTestId('declared-area').fill(String(area.toFixed(2)));
  await page.getByTestId('plot-save').click();
  await expect(page.getByText('Sin observaciones')).toBeVisible();
  // Bauer + 3 Einwilligungen + Parzelle warten in der Warteschlange
  await expect.poll(async () => Number((await page.getByTestId('pending-count').textContent())!.split(' ')[0])).toBeGreaterThanOrEqual(5);

  // ---- wieder online ----
  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await waitSynced(page);

  // Serverseitig prüfen
  const tok = await request.post('/api/auth/login', { data: { login: 'tecnico@demo.coop', password: 'demo-chacra-2026' } });
  const { accessToken } = await tok.json();
  const farmers = await (await request.get('/api/farmers?q=SINTETICO', { headers: { Authorization: `Bearer ${accessToken}` } })).json();
  const f = (farmers.items ?? farmers).find((x: { last_name: string }) => x.last_name === 'SINTETICO OFFLINE');
  expect(f).toBeTruthy();
  const plots = await (await request.get(`/api/plots?farmerId=${f.id}`, { headers: { Authorization: `Bearer ${accessToken}` } })).json();
  const list = plots.items ?? plots.features ?? plots;
  expect(list.length).toBe(1);
});

test('lot, risk and DDS (mock TRACES) as importer', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Correo o celular').fill('import@demo.de');
  await page.getByLabel('Contraseña').fill('demo-chacra-2026');
  await page.getByRole('button', { name: 'Ingresar', exact: true }).click();
  await page.getByRole('link', { name: 'Lotes y DDS' }).click();
  await page.getByRole('link', { name: 'SINT-LOT-2026-001' }).click();
  await expect(page.getByText('Art. 10 / 11')).toBeVisible();
  await page.getByRole('button', { name: 'Borrador DDS' }).click();
  await expect(page.getByTestId('dds')).toBeVisible();
  const row = page.getByTestId('dds').locator('tbody tr').first();
  await expect(row).toContainText('SINT-LOT-2026-001');
  // Das Demo-Los enthält absichtlich Parzellen mit offenem Prüffall → Risiko nicht vernachlässigbar → Einreichung gesperrt (Art. 3/10 EUDR)
  if ((await row.textContent())!.includes('not_negligible')) {
    await row.getByRole('button', { name: 'Enviar a TRACES' }).click();
    await expect(page.getByText(/risk_not_negligible/)).toBeVisible();
  } else {
    await row.getByRole('button', { name: 'Enviar a TRACES' }).click();
    await row.getByRole('button', { name: '⟳' }).click();
    await expect(row.getByTestId('ref')).toHaveText(/^26PE[0-9A-F]{10}$/i, { timeout: 15_000 });
  }
});
