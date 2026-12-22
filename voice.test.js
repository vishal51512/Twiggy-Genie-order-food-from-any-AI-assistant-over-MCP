import assert from "node:assert/strict";
import test from "node:test";
import { harness } from "./harness.js";
import { audioLimit, transcribeAudio } from "./voice.js";

function sample() {
  const b = Buffer.alloc(512);
  b.write("RIFF", 0);
  b.write("WAVE", 8);
  return b;
}
test("voice forwards only a validated clip and returns a bounded draft", async () => {
  const result = await transcribeAudio(
    sample(),
    "audio/wav",
    "test-only",
    async (url, req) => {
      assert.equal(url, "https://api.groq.com/openai/v1/audio/transcriptions");
      assert.equal(req.method, "POST");
      assert.equal(req.body.get("file").name, "clip.wav");
      assert.deepEqual(
        [...req.body.keys()],
        ["file", "model", "response_format", "temperature"],
      );
      return Response.json({ text: " " + "dessert ".repeat(90) });
    },
  );
  assert.equal(result.status, 200);
  assert.ok(result.body.text.startsWith("dessert"));
  assert.equal(result.body.text.length, 500);
});

test("voice rejects invalid or oversized audio, and handles silence", async () => {
  const noCall = async () => {
    assert.fail("Invalid clips must not reach the provider");
  };
  assert.equal(
    (await transcribeAudio(sample(), "text/plain", "key", noCall)).status,
    415,
  );
  assert.equal(
    (await transcribeAudio(Buffer.alloc(512), "audio/wav", "key", noCall))
      .status,
    400,
  );
  assert.equal(
    (
      await transcribeAudio(
        Buffer.concat([sample(), Buffer.alloc(audioLimit)]),
        "audio/wav",
        "key",
        noCall,
      )
    ).status,
    413,
  );
  assert.equal(
    (await transcribeAudio(sample(), "audio/wav", "", noCall)).status,
    503,
  );
  const silent = await transcribeAudio(
    sample(),
    "audio/wav",
    "test-only",
    async () =>
      Response.json({
        text: "hallucinated text",
        segments: [{ no_speech_prob: 0.98 }],
      }),
  );
  assert.equal(silent.status, 422);
  assert.equal(silent.body.text, undefined);
});

test("voice requires a first-party web session and cannot mutate its cart", async (t) => {
  const h = await harness(3160);
  t.after(h.stop);
  const post = (headers, body = sample()) =>
    fetch(h.base + "/api/voice/transcribe", {
      method: "POST",
      headers: { "content-type": "audio/wav", ...headers },
      body,
    });
  assert.equal((await post({})).status, 401);
  const token = await h.token();
  assert.equal((await post({ authorization: "Bearer " + token })).status, 401);
  const guest = await fetch(h.base + "/api/web/guest", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  assert.ok(guest.ok);
  const cookie = guest.headers.get("set-cookie").split(";")[0];
  assert.equal(
    (await post({ cookie, origin: "https://unrelated.example" })).status,
    403,
  );
  assert.equal(
    (
      await post(
        { cookie },
        Buffer.concat([sample(), Buffer.alloc(audioLimit)]),
      )
    ).status,
    413,
  );
  assert.equal((await post({ cookie })).status, 503);
  const cart = await fetch(h.base + "/api/tools/view_cart", {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: "{}",
  });
  assert.ok(cart.ok);
  assert.equal((await cart.json()).total, 0);
});
