const $ = (id) => document.getElementById(id),
  icons = () => lucide.createIcons(),
  aside = document.querySelector("aside");
const esc = (v) =>
  String(v)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll('"', "&quot;");
let token = localStorage.twiggy,
  profile,
  voice = false,
  busy = false,
  events,
  latest,
  config,
  currentCart = "";
const conversation = crypto.getRandomValues(new Uint32Array(4)).join("-");
const defaults = {
  diet: "veg",
  city: "Bengaluru",
  address: "City centre",
  budget: 500,
  allergens: [],
};
async function api(path, data, method = data ? "POST" : "GET", signal) {
  const r = await fetch("/api/" + path, {
    method,
    headers: {
      authorization: "Bearer " + token,
      "X-Genie-Conversation": conversation,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(data),
    signal,
  });
  if (!r.ok) throw Error((await r.json()).error);
  return ["chat", "events"].includes(path) ? r : await r.json();
}
function dialog(html) {
  $("body").innerHTML = html;
  $("modal").showModal();
  icons();
}
function bubble(text, cls = "bubble") {
  $("welcome").hidden = true;
  const el = document.createElement("div");
  el.className = cls;
  el.textContent = text;
  $("messages").append(el);
  scrollEnd();
  return el;
}
function scrollEnd() {
  $("feed").scrollTop = $("feed").scrollHeight;
}
function state(p) {
  profile = p;
  $("city").textContent = p.city;
  $("tags").innerHTML =
    '<span><i data-lucide="leaf"></i>' +
    {
      veg: "Vegetarian",
      nonveg: "Non-veg",
      jain: "Jain",
      eggetarian: "Eggetarian",
    }[p.diet] +
    "</span><span>₹" +
    p.budget +
    " budget</span>" +
    p.allergens.map((a) => "<span>No " + esc(a) + "</span>").join("");
  icons();
}
function receipt(c, edit = false) {
  return (
    "<h3>" +
    esc(c.restaurant) +
    "</h3><p>" +
    c.eta +
    " min · Free delivery</p>" +
    c.items
      .map(
        (d) =>
          '<div class="line">' +
          esc(d.name) +
          '<div class="row">' +
          (edit
            ? '<button data-change="-1" data-id="' +
              d.dish_id +
              '" aria-label="Reduce">−</button>'
            : "× ") +
          d.quantity +
          (edit
            ? '<button data-change="1" data-id="' +
              d.dish_id +
              '" aria-label="Increase">+</button>'
            : "") +
          "</div><b>₹" +
          d.price * d.quantity +
          "</b></div>",
      )
      .join("") +
    '<div class="line"><b>Total</b><b>₹' +
    c.total +
    "</b></div>"
  );
}
async function refresh() {
  const c = await api("tools/view_cart", {});
  const signature = JSON.stringify(c.items);
  if (currentCart && currentCart !== signature && !busy) {
    $("messages")
      .querySelectorAll("button")
      .forEach((b) => b.remove());
    if (c.items.length)
      bubble(
        "Your cart changed. Review the updated order before confirming.",
        "trace",
      );
  }
  currentCart = signature;
  $("counter").textContent = c.items.reduce((sum, d) => sum + d.quantity, 0);
  $("basket").innerHTML = !c.items.length
    ? $("empty").innerHTML
    : receipt(c, true) +
      '<button class="primary" data-ask="preview">Review order</button><button id="share"><i data-lucide="users"></i>Start group order</button>';
  if ($("share")) $("share").onclick = share;
  icons();
  $("basket")
    .querySelectorAll("[data-change]")
    .forEach(
      (b) =>
        (b.onclick = async () => {
          if (busy) return;
          try {
            await api("tools/add_to_cart", {
              dish_id: b.dataset.id,
              mode: "set",
              quantity:
                c.items.find((x) => x.dish_id === b.dataset.id).quantity +
                Number(b.dataset.change),
            });
            await refresh();
            $("messages")
              .querySelectorAll("button")
              .forEach((b) => b.remove());
          } catch (e) {
            alert(e.message);
          }
        }),
    );
}
async function stream(r, fn) {
  const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) return;
    buf += value;
    const lines = buf.split("\n");
    buf = lines.pop();
    for (const l of lines)
      if (l && !l.startsWith(":")) fn(JSON.parse(l.replace(/^data: /, "")));
  }
}
async function ask(message) {
  if (!message.trim() || busy) return;
  busy = true;
  $("send").disabled = true;
  aside.classList.remove("show");
  $("messages")
    .querySelectorAll("button")
    .forEach((b) => b.remove());
  bubble(message, "bubble mine");
  $("prompt").value = "";
  const trace = bubble("Thinking…", "trace"),
    steps = [];
  let answer, summary, options;
  try {
    await stream(await api("chat", { message }), (e) => {
      if (e.tool) {
        steps.push(e.tool.replaceAll("_", " "));
        trace.textContent = "✦  " + steps.join("  →  ");
      }
      if (e.options) options = e.options;
      if (e.preview) {
        summary = bubble("", "summary");
        summary.innerHTML = receipt(e.preview);
      }
      if (e.order) latest = e.order.order_id;
      if (e.text) {
        answer ??= bubble("");
        answer.textContent += e.text;
      }
      scrollEnd();
    });
    if (!steps.length) trace.remove();
    if (options && answer)
      answer.insertAdjacentHTML(
        "beforeend",
        '<div class="picks">' +
          options
            .map(
              (d, i) =>
                '<button data-ask="' +
                ["first", "second", "third"][i] +
                '">+ ' +
                esc(d.name) +
                "</button>",
            )
            .join("") +
          "</div>",
      );
    if (summary || answer?.textContent.includes("yes again"))
      answer.insertAdjacentHTML(
        "beforeend",
        '<button class="primary" data-ask="yes">Yes, place order</button>',
      );
    if (voice && answer && window.speechSynthesis)
      speechSynthesis.speak(new SpeechSynthesisUtterance(answer.textContent));
    await refresh();
  } catch (e) {
    bubble(e.message);
  } finally {
    busy = false;
    $("send").disabled = false;
    scrollEnd();
  }
}
function settings(mode = "profile") {
  const p = profile,
    auth = mode !== "profile";
  const field = (label, key, value = "", type = "text") =>
    "<label>" +
    label +
    '<input type="' +
    type +
    '" name="' +
    key +
    '" value="' +
    esc(value) +
    '" ' +
    (key === "allergens" ? "" : "required") +
    "></label>";
  const select = (label, key, values) =>
    "<label>" +
    label +
    '<select name="' +
    key +
    '">' +
    values
      .map(
        (v) =>
          "<option " +
          (v === p[key] ? "selected" : "") +
          ">" +
          esc(v) +
          "</option>",
      )
      .join("") +
    "</select></label>";
  dialog(
    "<h2>" +
      { profile: "Your preferences", login: "Log in", signup: "Sign up" }[
        mode
      ] +
      '</h2><form id="settings">' +
      (auth
        ? field("Email", "email", "", "email") +
          field("Password (8+ characters)", "password", "", "password")
        : "") +
      (mode === "login"
        ? ""
        : select("City", "city", config.cities) +
          field("Address", "address", p.address) +
          select("Diet", "diet", ["veg", "nonveg", "jain", "eggetarian"]) +
          field(
            "Allergens, comma separated",
            "allergens",
            p.allergens.join(", "),
          ) +
          field("Budget in ₹", "budget", p.budget, "number")) +
      '<p id="error"></p><button class="primary">' +
      (auth ? "Continue" : "Save and reset cart") +
      "</button></form>" +
      (p.email
        ? "<p>" + esc(p.email) + '</p><button id="logout">Log out</button>'
        : '<div class="row"><button id="login">Log in</button><button id="signup">Sign up</button></div>'),
  );
  for (const key of ["login", "signup"])
    if ($(key)) $(key).onclick = () => settings(key);
  if ($("logout"))
    $("logout").onclick = async () => {
      await api("logout", {});
      delete localStorage.twiggy;
      location.reload();
    };
  $("settings").onsubmit = async (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.target));
    if (data.city) {
      data.budget = Number(data.budget);
      data.allergens = data.allergens
        .split(",")
        .map((a) => a.trim())
        .filter(Boolean);
    }
    try {
      if (auth) {
        localStorage.twiggy = (await api(mode, data)).token;
        location.reload();
      } else {
        state(await api("profile", data, "PUT"));
        $("modal").close();
        reset();
        await refresh();
      }
    } catch (e) {
      $("error").textContent = e.message;
    }
  };
}
function reset() {
  $("welcome").hidden = false;
  $("messages").replaceChildren();
  $("prompt").value = "";
}
$("reset").onclick = async () => {
  if (!busy) {
    await stream(await api("chat", { message: "new chat" }), () => {});
    reset();
  }
};
$("history").onclick = async () => {
  const orders = await api("orders");
  dialog(
    "<h2>Orders</h2>" +
      (orders
        .map(
          (o) =>
            receipt(o) +
            "<p>" +
            o.status.replaceAll("_", " ") +
            "</p>" +
            (["ACCEPTED", "PLACED"].includes(o.status)
              ? '<button data-cancel="' + o.order_id + '">Cancel order</button>'
              : ""),
        )
        .join("") || "No orders yet."),
  );
  document.querySelectorAll("[data-cancel]").forEach(
    (b) =>
      (b.onclick = async () => {
        try {
          await api("tools/cancel_order", { order_id: b.dataset.cancel });
          $("history").click();
        } catch (e) {
          alert(e.message);
        }
      }),
  );
};
$("closeBtn").onclick = () => $("modal").close();
$("edit").onclick =
  $("account").onclick =
  $("locationBtn").onclick =
    () => settings();
$("cartBtn").onclick = () => aside.classList.add("show");
$("hideCart").onclick = () => aside.classList.remove("show");
$("sound").onclick = () => {
  voice = !voice;
  $("sound").innerHTML =
    '<i data-lucide="' + (voice ? "volume-2" : "volume-x") + '"></i>';
  icons();
  if (!voice) window.speechSynthesis?.cancel();
};
$("mic").onclick = () => {
  const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Speech)
    return alert("Speech recognition is unavailable in this browser.");
  const rec = new Speech();
  rec.lang = "en-IN";
  rec.onresult = (e) => ($("prompt").value = e.results[0][0].transcript);
  rec.onend = () => ($("mic").style.color = "");
  rec.onerror = (e) => alert(e.error);
  rec.start();
  $("mic").style.color = "red";
};
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-ask]");
  if (b) ask(b.dataset.ask);
});
$("composer").onsubmit = (e) => {
  e.preventDefault();
  ask($("prompt").value);
};
function share() {
  dialog(
    '<h2>Group order</h2><p>Anyone with a link can add dishes from this restaurant for 30 minutes. Only you can check out. A new link replaces the old one.</p><button class="primary" id="invite">Create invite link</button><div id="link"></div><button id="stopGroup">Stop sharing</button>',
  );
  $("invite").onclick = async () => {
    try {
      const { key } = await api("group/create", {});
      $("link").innerHTML =
        '<input aria-label="Invite link" id="shareLink" readonly><button id="copy">Copy link</button>';
      $("shareLink").value = location.origin + "/#group=" + key;
      $("copy").onclick = async () => {
        $("shareLink").select();
        try {
          await navigator.clipboard.writeText($("shareLink").value);
          $("copy").textContent = "Copied";
        } catch {
          $("copy").textContent = "Select and copy the link";
        }
      };
    } catch (e) {
      $("link").textContent = e.message;
    }
  };
  $("stopGroup").onclick = async () => {
    await api("group/stop", {});
    $("modal").close();
  };
}
async function join(key) {
  const menu = await api("group/menu", { key });
  dialog(
    "<h2>" +
      esc(menu.name) +
      "</h2><p>Group order in " +
      esc(menu.city) +
      '. Your choices go into the host’s cart. Check your dietary preferences before adding food.</p><button id="setPrefs">Edit preferences</button><p role="status" id="added"></p>' +
      (menu.dishes
        .map(
          (d) =>
            '<div class="line">' +
            esc(d.name) +
            " · ₹" +
            d.price +
            '<button data-group="' +
            esc(d.dish_id) +
            '">Add</button></div>',
        )
        .join("") || "<p>No matching dishes.</p>"),
  );
  $("setPrefs").onclick = () => settings();
  document.querySelectorAll("[data-group]").forEach(
    (b) =>
      (b.onclick = async () => {
        b.disabled = true;
        try {
          await api("group/add", { key, dish_id: b.dataset.group });
          b.textContent = "Added ✓";
        } catch (e) {
          b.textContent = "Try again";
          $("added").textContent = e.message;
          $("added").scrollIntoView();
        } finally {
          b.disabled = false;
        }
      }),
  );
}
async function watch() {
  let prev, revision;
  while (!events.signal.aborted) {
    try {
      await stream(
        await api("events", undefined, "GET", events.signal),
        (o) => {
          if (o.cartRevision !== revision) {
            revision = o.cartRevision;
            refresh().catch(console.error);
          }
          if (
            o.id &&
            o.id === latest &&
            o.status !== prev &&
            o.status !== "PLACED"
          )
            bubble("Order update · " + o.status.replaceAll("_", " "), "trace");
          prev = o.status;
        },
      );
    } catch (e) {
      if (e.message === "Sign in required") return;
    }
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
}
async function start() {
  icons();
  config = await api("config");
  defaults.city = config.cities[0];
  const hour = Number(
    new Date().toLocaleString("en-GB", {
      hour: "2-digit",
      hourCycle: "h23",
      timeZone: "Asia/Kolkata",
    }),
  );
  const meal =
    hour < 11
      ? "Breakfast"
      : hour < 15
        ? "Lunch"
        : hour < 18
          ? "Snack"
          : "Dinner";
  $("meal").dataset.ask = "Suggest " + meal.toLowerCase();
  $("mealName").textContent = meal + " picks";
  if (token)
    try {
      profile = await api("profile");
    } catch (e) {
      if (e.message !== "Sign in required") throw e;
    }
  if (!profile) {
    token = localStorage.twiggy = (await api("eval/token", defaults)).token;
    profile = defaults;
  }
  state(profile);
  await refresh();
  events = new AbortController();
  watch();
  if (/^#group=[a-f0-9]{64}$/.test(location.hash))
    await join(location.hash.slice(7));
}
start().catch((e) => bubble(e.message));
