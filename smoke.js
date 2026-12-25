import { chromium } from "playwright";
import assert from "node:assert/strict";
import { harness } from "./harness.js";
const h = await harness(3173);
let browser;
try {
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
    args: ["--no-sandbox"],
  });
  const page = await browser.newPage({
    viewport: { width: 1380, height: 880 },
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const member = await browser.newPage({
    viewport: { width: 360, height: 800 },
  });
  member.on("pageerror", (e) => errors.push(e.message));
  const signIn = async () => {
    await member.locator("#auth-email").fill("member@example.test");
    await member.locator("#auth-password").fill("test-pass-123");
    await member.locator("#auth-submit").click();
  };
  await member.emulateMedia({ reducedMotion: "reduce" });
  await member.goto(h.base + "/signup");
  assert.equal(await member.locator("canvas").count(), 0);
  await member.getByRole("button", { name: "Show password" }).click();
  assert.equal(
    await member.locator("#auth-password").getAttribute("type"),
    "text",
  );
  await member.getByRole("button", { name: "Hide password" }).click();
  assert.equal(
    await member.locator("#auth-password").getAttribute("type"),
    "password",
  );
  await signIn();
  await member.waitForURL("**/preferences");
  await member.locator("#city").selectOption("Pune");
  await member.locator("#diet").selectOption("jain");
  await member.locator("#address").fill("Test address");
  await member.locator("#allergens").fill("peanuts");
  await member.locator("#budget").fill("430");
  await member.locator("#preferences-save").click();
  await member.locator("#tags span").first().waitFor({ state: "attached" });
  await member.locator("#account").click();
  await member.locator("#logout").click();
  await member.waitForURL("**/login");
  assert.equal(
    (await member.request.get(h.base + "/api/profile")).status(),
    401,
  );
  await signIn();
  await member.locator("#tags span").first().waitFor({ state: "attached" });
  await member.locator("#account").click();
  for (const [field, value] of Object.entries({
    city: "Pune",
    diet: "jain",
    allergens: "peanuts",
    budget: "430",
    address: "Test address",
  })) {
    assert.equal(
      await member.locator(`#settings [name="${field}"]`).inputValue(),
      value,
    );
  }
  await member.close();
  console.log("Signup, preferences, logout and returning login verified");
  await page.goto(h.base);
  await page.getByRole("button", { name: "Try as a guest" }).click();
  await page.locator("#tags span").first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  const checkSuggestions = async () => {
    const tops = await page
      .locator(".cards button")
      .evaluateAll((buttons) =>
        buttons.map((button) => button.getBoundingClientRect().top),
      );
    assert.equal(new Set(tops).size, 1, "All featured cards fit on one row");
    await page.getByRole("button", { name: "Sweet & light" }).waitFor();
  };
  await checkSuggestions();
  await page.screenshot({ path: "/tmp/d.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth),
    390,
  );
  await checkSuggestions();
  await page.screenshot({ path: "/tmp/m.png" });
  await page.locator(".cards button").first().click();
  await page.locator('[data-scene="meal"]').waitFor();
  assert.equal(await page.locator('[data-scene="bag"]').count(), 0);
  await page.locator("#badge").waitFor({ timeout: 5000 });
  await page.locator("#cartBtn").click();
  assert.equal(await page.locator("#badge").textContent(), "1");
  assert.equal(
    await page.evaluate(() => document.activeElement.id),
    "hideCart",
  );
  const left = await page.locator("#spent").evaluate((el) => el.max - el.value);
  assert.equal(
    await page.locator("#remaining").textContent(),
    "₹" + left + " left",
  );
  await page.keyboard.press("Escape");
  assert.equal(await page.evaluate(() => document.activeElement.id), "cartBtn");
  await page.locator("[data-ask=yes]").click({ timeout: 5000 });
  await page.locator('[data-scene="bag"]').waitFor();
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
  const customer = await browser.newPage({
    viewport: { width: 390, height: 844 },
  });
  customer.on("pageerror", (e) => errors.push(e.message));
  await customer.emulateMedia({ reducedMotion: "reduce" });
  await customer.goto(h.base);
  await customer.getByRole("button", { name: "Try as a guest" }).click();
  await customer.locator("#tags span").first().waitFor();
  assert.equal(
    await customer.evaluate(() => document.documentElement.scrollWidth),
    390,
  );
  await customer.getByRole("button", { name: "Browse restaurants" }).click();
  await customer.locator("#browse-list article").first().waitFor();
  await customer.locator("#browse-query").fill("dosa");
  await customer
    .locator("#browse-status")
    .filter({ hasText: /\d+ restaurants/ })
    .waitFor();
  await customer.locator("#browse-list button").first().click();
  await customer.locator("#menu-query").waitFor();
  await customer.locator("#menu-query").fill("dosa");
  await customer.locator("#browse-list button").first().waitFor();
  await customer.locator("#browse-list button").first().click();
  await customer
    .locator("#browse-status")
    .filter({ hasText: /added · cart total/ })
    .waitFor();
  await customer.locator("#closeBtn").click();
  assert.equal(
    await customer.locator('[data-ask="yes"]').count(),
    0,
    "No automatic checkout",
  );
  await customer.locator("#cartBtn").click();
  assert.equal(await customer.locator("#counter").textContent(), "1");
  await customer.getByRole("button", { name: "Review order" }).click();
  await customer.locator('[data-ask="yes"]').waitFor();
  await customer.close();
  assert.deepEqual(errors, []);
  console.log(
    "Searchable catalogue, mobile menu, add-only and explicit review verified",
  );
  console.log(
    "Mobile confirmation, live status, group contribution and preview invalidation verified",
  );
} finally {
  h.stop();
  await browser?.close();
}
