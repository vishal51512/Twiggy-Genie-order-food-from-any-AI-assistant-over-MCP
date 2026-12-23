// Local follow-up checks. Keep these separate from the single-turn organizer score.
import assert from "node:assert/strict";
import { harness } from "../harness.js";
import { source, readRows } from "../catalogue.js";
import { join } from "node:path";
assert.equal(source, "imported", "Set TWIGGY_DATA to the organizer directory");
const cases = readRows(
  join(process.env.TWIGGY_DATA, "intents.json"),
  "intents",
);
const h = await harness(3219);
try {
  let completed = 0,
    refused = 0;
  for (const { id, profile, text } of cases) {
    const tok = await h.token(profile);
    const chat = (message) => h.post("chat", { message }, tok);
    const response = await chat(text);
    assert(!response.some((e) => e.order || e.error), String(id));
    const preview = response.find((e) => e.preview)?.preview;
    const cart = await h.post("tools/view_cart", {}, tok);
    if (!preview) {
      assert.equal(cart.items.length, 0);
      assert(
        !(await chat("yes")).some((e) => e.order || e.tool === "place_order"),
      );
      refused++;
      continue;
    }
    assert.deepEqual(preview.items, cart.items);
    assert.equal(preview.total, cart.total);
    if (/for two/i.test(text))
      assert.equal(
        cart.items.reduce((n, d) => n + d.quantity, 0),
        2,
      );
    if (/chicken biryani/i.test(text))
      assert(cart.items.every((d) => /chicken biryani/i.test(d.name)));
    let confirmed = await chat("yes");
    if (cart.total > 2000) {
      assert(!confirmed.some((e) => e.order));
      confirmed = await chat("yes");
    }
    const receipt = confirmed.find((e) => e.order)?.order;
    assert.deepEqual(receipt?.items, cart.items);
    assert.equal(receipt.total, cart.total);
    assert.equal((await h.post("tools/view_cart", {}, tok)).total, 0);
    assert(
      !(await chat("yes")).some((e) => e.order || e.tool === "place_order"),
    );
    completed++;
  }
  console.log({ confirmedPreviews: completed, blockedWithoutPreview: refused });
} finally {
  h.stop();
}
