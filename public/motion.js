// Decorations never gate a message, a tool call or a confirmation.
const reduce = matchMedia("(prefers-reduced-motion: reduce)");
let engine,
  frame,
  active,
  generation = 0;
const visible = new Set();
function stop() {
  generation++;
  cancelAnimationFrame(frame);
  if (active) {
    active.classList.remove("animated");
    active.querySelector("canvas")?.remove();
    active = null;
  }
}
async function play(host) {
  stop();
  if (!host || reduce.matches || document.hidden) return;
  active = host;
  const id = generation;
  try {
    engine ??= import("./scenes.js").then((m) => m.createStage());
    const stage = await engine;
    if (generation !== id) return;
    stage.canvas.addEventListener("webglcontextlost", stop, { once: true });
    const size = host.dataset.scene === "chef" ? host.clientWidth : 110;
    stage.resize(
      Math.min(720, Math.ceil(size * Math.min(2, devicePixelRatio + 0.5))),
    );
    const start = performance.now();
    let previous = -Infinity;
    function tick(now) {
      if (generation !== id) return;
      const t = Math.max(0, Math.min(4.6, (now - start) / 1000));
      if (now - previous >= 30 || t === 4.6) {
        previous = now;
        stage.draw(host.dataset.scene, t);
      }
      if (t < 4.6) frame = requestAnimationFrame(tick);
    }
    tick(start);
    host.prepend(stage.canvas);
    host.classList.add("animated");
  } catch {
    if (generation === id) stop();
  }
}
function update() {
  const last = [...visible].filter((el) => el.isConnected).at(-1);
  if (document.hidden || reduce.matches) stop();
  else if (last !== active) play(last);
}
const observer = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (e.isIntersecting && e.intersectionRatio > 0) visible.add(e.target);
    else visible.delete(e.target);
  }
  update();
});
for (const el of document.querySelectorAll("[data-scene]")) {
  observer.observe(el);
  el.addEventListener("pointerenter", () => {
    if (el === active) play(el);
  });
}
const chat = document.getElementById("messages");
if (chat) {
  // Only the latest receipt or successful placement needs a live canvas.
  let latest;
  new MutationObserver((records) => {
    const next = records.at(-1).target;
    if (next && latest !== next) {
      if (latest) {
        observer.unobserve(latest);
        visible.delete(latest);
      }
      latest = next;
      observer.observe(next);
      update();
    }
  }).observe(chat, {
    subtree: true,
    attributes: true,
    attributeFilter: ["data-scene"],
  });
}
document.addEventListener("visibilitychange", update);
reduce.addEventListener("change", update);
