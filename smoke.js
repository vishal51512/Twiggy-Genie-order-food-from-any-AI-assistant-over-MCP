import { chromium } from "playwright";
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  args: ["--no-sandbox"],
});
const page = await browser.newPage({ viewport: { width: 1380, height: 880 } });
page.on("pageerror", (e) => console.log(e.message));
await page.goto("http://localhost:3000");
await page.waitForTimeout(500);
await page.screenshot({ path: "/tmp/d.png" });
await page.setViewportSize({ width: 390, height: 844 });
await page.waitForTimeout(400);
await page.screenshot({ path: "/tmp/m.png" });
await page.locator(".cards button").first().click();
await page.locator("[data-ask=yes]").click({ timeout: 5000 });
await page.getByText(/Order placed/).waitFor({ timeout: 5000 });
await browser.close();
