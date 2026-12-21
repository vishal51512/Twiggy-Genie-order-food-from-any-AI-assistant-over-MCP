import { chromium } from "playwright";
import assert from "node:assert/strict";
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  args: ["--no-sandbox"],
});
try {
  const page = await browser.newPage({
    viewport: { width: 1380, height: 880 },
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("http://localhost:3000");
  await page.getByRole("button", { name: "Try as a guest" }).click();
  await page.locator("#tags span").first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: "/tmp/d.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth),
    390,
  );
  await page.screenshot({ path: "/tmp/m.png" });
  await page.locator(".cards button").first().click();
  await page.locator("[data-ask=yes]").click({ timeout: 5000 });
  await page.getByText(/Order placed/).waitFor({ timeout: 5000 });
  await page.getByText(/Order update · ACCEPTED/).waitFor({ timeout: 10000 });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.locator("#prompt").fill("pizza");
  await page.locator("#send").click();
  await page.locator("#share").click({ timeout: 5000 });
  await page.locator("#invite").click();
  const link = await page.locator("#shareLink").inputValue();
  const friend = await browser.newPage();
  friend.on("pageerror", (e) => errors.push(e.message));
  await friend.goto(link);
  await friend.getByRole("button", { name: "Try as a guest" }).click();
  await friend.locator("[data-group]").first().click();
  await friend.getByText("Added ✓").waitFor();
  await page.locator("#closeBtn").click();
  await page
    .locator("#counter")
    .filter({ hasText: /^2$/ })
    .waitFor({ timeout: 5000 });
  await page.getByText(/Your cart changed/).waitFor({ timeout: 5000 });
  assert.equal(await page.locator("[data-ask=yes]").count(), 0);
  assert.deepEqual(errors, []);
  console.log(
    "Mobile confirmation, live status, group contribution and preview invalidation verified",
  );
} finally {
  await browser.close();
}
