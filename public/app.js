const $ = (id) => document.getElementById(id),
  icons = () => lucide.createIcons(),
  aside = document.querySelector("aside");
const esc = (v) =>
  String(v)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll('"', "&quot;");
let profile,
  voice = false,
  busy = false,
  events,
  latest,
  config,
  currentCart = "";
const conversation = crypto.getRandomValues(new Uint32Array(4)).join("-");
async function api(path, data, method = data ? "POST" : "GET", signal) {
  const r = await fetch("/api/" + path, {
    method,
    headers: {
      "X-Genie-Conversation": conversation,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(data),
    signal,
  });
  if (r.status === 401) location.replace("/login");
  if (!r.ok) {
    const response = await r.json().catch(() => null);
    const message = typeof response?.error === "string" ? response.error : null;
    throw Error(
      message ||
        (r.status >= 500
          ? "Twiggy is temporarily unavailable. Please try again in a moment."
          : "That request couldn’t be completed. Please try again."),
    );
  }
  return ["chat", "events"].includes(path) ? r : await r.json();
}
function dialog(html, mode = "") {
  $("modal").classList.toggle("catalogue-dialog", mode === "catalogue");
  $("body").innerHTML = html;
  if (!$("modal").open) $("modal").showModal();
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
    p.allergens.map((a) => "<span>No " + esc(a) + "</span>").join("") +
    (p.orderPolicy?.max_price !== undefined
      ? "<span>Order cap ₹" + p.orderPolicy.max_price + "</span>"
      : "") +
    (p.orderPolicy?.exclude_allergens || [])
      .filter((a) => !p.allergens.includes(a))
      .map(
        (a) =>
          "<span>" +
          (/verification required/.test(a) ? "Strict: " : "Chat: no ") +
          esc(a) +
          "</span>",
      )
      .join("");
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
function cartNotice(message = "", problem = false) {
  const el = $("cart-notice");
  el.textContent = message;
  el.hidden = !message;
  el.classList.toggle("problem", problem);
}
const disableConfirmation = () =>
  $("messages")
    .querySelectorAll('[data-ask="yes"]')
    .forEach((b) => b.remove());
async function refresh() {
  const c = await api("tools/view_cart", {});
  const signature = JSON.stringify(c);
  const changed = currentCart !== signature;
  if (currentCart && changed && !busy) {
    disableConfirmation();
    if (c.items.length)
      bubble(
        "Your cart changed. Review the updated order before confirming.",
        "trace",
      );
  }
  currentCart = signature;
  $("counter").textContent = c.items.reduce((sum, d) => sum + d.quantity, 0);
  $("badge").textContent = $("counter").textContent;
  $("badge").hidden = !c.items.length;
  const activeBudget = Math.min(
    profile.budget,
    profile.orderPolicy?.max_price ?? Infinity,
  );
  $("spent").max = Math.max(1, activeBudget);
  $("spent").value = c.total;
  const left = activeBudget - c.total;
  $("remaining").textContent =
    "₹" + Math.abs(left) + (left < 0 ? " over" : " left");
  // Do not replace live controls on every event poll if nothing changed.
  if (!changed && $("basket").children.length) return;
  $("basket").innerHTML = !c.items.length
    ? $("empty").innerHTML
    : receipt(c, true) +
      '<button class="primary" data-ask="preview">Review order</button><button id="share"><i data-lucide="users"></i>Start group order</button><button class="clear-cart" data-ask="clear cart">Clear cart</button>';
  if ($("share")) $("share").onclick = share;
  icons();
  $("basket")
    .querySelectorAll("[data-change]")
    .forEach(
      (b) =>
        (b.onclick = async () => {
          if (busy) return;
          busy = true;
          cartNotice("");
          try {
            await api("tools/add_to_cart", {
              dish_id: b.dataset.id,
              mode: "set",
              quantity:
                c.items.find((x) => x.dish_id === b.dataset.id).quantity +
                Number(b.dataset.change),
            });
            state(await api("profile"));
            await refresh();
            disableConfirmation();
            cartNotice("Cart updated. Review the order when you’re ready.");
          } catch (e) {
            cartNotice(e.message, true);
          } finally {
            busy = false;
          }
        }),
    );
}
async function stream(r, fn) {
  const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) {
      const last = buf.trim();
      if (last && !last.startsWith(":"))
        fn(JSON.parse(last.replace(/^data: /, "")));
      return;
    }
    buf += value;
    const lines = buf.split("\n");
    buf = lines.pop();
    for (const l of lines)
      if (l && !l.startsWith(":")) fn(JSON.parse(l.replace(/^data: /, "")));
  }
}
async function ask(message, displayMessage = message) {
  if (!message.trim() || busy) return;
  busy = true;
  $("send").disabled = true;
  toggleCart(false);
  if (/^(?:add suggestion |add dish to basket )/i.test(message))
    disableConfirmation();
  else
    $("messages")
      .querySelectorAll("button")
      .forEach((b) => b.remove());
  bubble(displayMessage, "bubble mine");
  $("prompt").value = "";
  const trace = bubble("Thinking…", "trace"),
    steps = [];
  cartNotice("");
  let placed = false;
  let answer, summary, options, restaurants, restaurantMenu, restaurantRanking;
  try {
    await stream(await api("chat", { message }), (e) => {
      if (e.tool) {
        steps.push(e.tool.replaceAll("_", " "));
        trace.textContent = "✦  " + steps.join("  →  ");
      }
      if (e.options) options = e.options;
      if (e.restaurants) restaurants = e.restaurants;
      if (e.restaurantRanking) restaurantRanking = e.restaurantRanking;
      if (e.restaurantMenu) restaurantMenu = e.restaurantMenu;
      if (e.preview) {
        summary = bubble("", "summary");
        summary.innerHTML = receipt(e.preview);
        summary.dataset.scene = "meal";
      }
      if (e.order) {
        latest = e.order.order_id;
        placed = true;
      }
      if (e.text) {
        answer ??= bubble("");
        answer.textContent += e.text;
      }
      scrollEnd();
    });
    if (placed && answer) answer.dataset.scene = "bag";
    if (!steps.length) trace.remove();
    if (options && answer)
      answer.insertAdjacentHTML(
        "beforeend",
        '<div class="picks">' +
          options
            .map(
              (d, i) =>
                '<button data-ask="' +
                (d.discovery
                  ? "add suggestion " + esc(d.dish_id)
                  : ["first", "second", "third"][i]) +
                '">' +
                (d.discovery && !d.can_add ? "Explore " : "+ ") +
                esc(d.name) +
                "</button>",
            )
            .join("") +
          "</div>",
      );
    if (restaurants && answer) {
      const cards = document.createElement("div");
      cards.className = "restaurant-results";
      const label = document.createElement("small");
      label.textContent =
        restaurantRanking === "model-assisted"
          ? "Genie AI-ranked restaurants"
          : "Catalogue-ranked restaurants";
      cards.append(label);
      for (const r of restaurants) {
        const card = document.createElement("article");
        card.className = "restaurant-card";
        const heading = document.createElement("h3");
        heading.textContent = r.name;
        const details = document.createElement("p");
        details.textContent =
          r.cuisine +
          " · ★ " +
          r.rating +
          " · from ₹" +
          Math.min(...r.dishes.map((d) => d.price)) +
          " · " +
          Math.min(...r.dishes.map((d) => d.eta)) +
          " min";
        const examples = document.createElement("small");
        examples.textContent = r.dishes
          .slice(0, 3)
          .map((d) => d.name)
          .join(" · ");
        const button = document.createElement("button");
        button.dataset.ask = "Show menu " + r.restaurant_id;
        button.dataset.display = "Show menu at " + r.name;
        button.textContent = "View menu";
        button.setAttribute("aria-label", "View menu at " + r.name);
        card.append(heading, details, examples, button);
        cards.append(card);
      }
      answer.append(cards);
    }
    if (restaurantMenu && answer) {
      const menu = document.createElement("div");
      menu.className = "restaurant-results menu-results";
      for (const d of restaurantMenu.dishes) {
        const row = document.createElement("article");
        row.className = "restaurant-card menu-item";
        const info = document.createElement("div");
        const heading = document.createElement("h3");
        heading.textContent = d.name;
        const details = document.createElement("p");
        details.textContent =
          "₹" +
          d.price +
          " · " +
          d.eta +
          " min · " +
          (d.veg
            ? d.jain
              ? "Jain-friendly"
              : "Veg"
            : d.egg
              ? "Egg"
              : "Non-veg") +
          " · Spice " +
          d.spice +
          "/5 · Prep " +
          d.prep_minutes +
          " min · ★ " +
          d.rating;
        const allergens = document.createElement("small");
        allergens.textContent = d.allergens.length
          ? "Listed allergens: " + d.allergens.join(", ")
          : "No listed allergens";
        info.append(heading, details, allergens);
        const button = document.createElement("button");
        button.dataset.ask = "Add dish to basket " + d.dish_id;
        button.dataset.display = "Add " + d.name;
        button.textContent = "+ Add";
        button.setAttribute(
          "aria-label",
          "Add " + d.name + " for ₹" + d.price + ", " + d.eta + " min",
        );
        row.append(info, button);
        menu.append(row);
      }
      answer.append(menu);
    }
    if (options && answer) {
      const links = document.createElement("div");
      links.className = "picks";
      for (const d of options.filter(
        (d, i, a) =>
          a.findIndex((x) => x.restaurant_id === d.restaurant_id) === i,
      )) {
        const button = document.createElement("button");
        button.dataset.ask = "Show menu " + d.restaurant_id;
        button.dataset.display = "Show menu at " + d.restaurant;
        button.textContent = "Menu · " + d.restaurant;
        links.append(button);
      }
      answer.append(links);
    }
    if (answer && (summary || answer.textContent.includes("yes again")))
      answer.insertAdjacentHTML(
        "beforeend",
        '<button class="primary" data-ask="yes">Yes, place order</button>',
      );
    if (voice && !recording && answer && window.speechSynthesis)
      speechSynthesis.speak(new SpeechSynthesisUtterance(answer.textContent));
    state(await api("profile"));
    await refresh();
  } catch (e) {
    trace.remove();
    // Never retry checkout automatically. A failed response may follow a
    // committed action; refresh the cart before the user tries again.
    bubble(
      e.message || "Connection interrupted. Check your cart before retrying.",
    );
    await refresh().catch(() => {});
  } finally {
    busy = false;
    $("send").disabled = false;
    scrollEnd();
  }
}
// A conventional catalogue complements the conversational recommendations.
// All entries and variants are server-issued; no invented descriptions or prices.
let browseGeneration = 0;
function showCatalogueError(message) {
  const el = $("browse-status");
  if (el) {
    el.textContent = message;
    el.classList.add("problem");
  }
}
async function browseRestaurants() {
  const generation = ++browseGeneration;
  dialog(
    '<h2>Explore restaurants</h2><p class="browse-subtitle">Available in ' +
      esc(profile.city) +
      " · filtered by your dietary preferences and saved budget</p>" +
      '<label>Search restaurants or dishes<input id="browse-query" placeholder="Try dosa, South Indian, or a restaurant name" autocomplete="off"></label>' +
      '<div class="browse-filters"><label>Cuisine<select id="browse-cuisine"><option value="">All cuisines</option></select></label>' +
      '<label>Sort by<select id="browse-sort"><option value="rating">Top rated</option><option value="eta">Fastest delivery</option><option value="price">Lowest price</option></select></label></div>' +
      '<p id="browse-status" role="status">Loading restaurants…</p><div id="browse-list" class="catalogue-results"></div>',
    "catalogue",
  );
  let results;
  try {
    results = (await api("tools/search_restaurants", {})).restaurants;
  } catch (e) {
    if (generation === browseGeneration) showCatalogueError(e.message);
    return;
  }
  if (generation !== browseGeneration || !$("browse-list")) return;
  for (const cuisine of [...new Set(results.map((r) => r.cuisine))].sort()) {
    const opt = document.createElement("option");
    opt.value = opt.textContent = cuisine;
    $("browse-cuisine").append(opt);
  }
  const cheapest = (r) => Math.min(...r.dishes.map((d) => d.price));
  const fastest = (r) => Math.min(...r.dishes.map((d) => d.eta));
  let queryResults = results,
    queryGeneration = 0,
    timer;
  function render() {
    if (!$("browse-list") || generation !== browseGeneration) return;
    const cuisine = $("browse-cuisine").value,
      sort = $("browse-sort").value;
    const rows = queryResults
      .filter((r) => !cuisine || r.cuisine === cuisine)
      .sort((a, b) =>
        sort === "eta"
          ? fastest(a) - fastest(b)
          : sort === "price"
            ? cheapest(a) - cheapest(b)
            : b.rating - a.rating,
      );
    $("browse-status").classList.remove("problem");
    $("browse-status").textContent = rows.length
      ? rows.length + " restaurants"
      : "No restaurants match your catalogue filters. If a strict ingredient or allergy requirement cannot be verified, review Preferences; do not relax a genuine restriction.";
    $("browse-list").replaceChildren();
    for (const r of rows) {
      const card = document.createElement("article");
      card.className = "restaurant-card";
      card.innerHTML =
        "<h3>" +
        esc(r.name) +
        "</h3><p>" +
        esc(r.cuisine) +
        " · ★ " +
        r.rating +
        " · from ₹" +
        cheapest(r) +
        " · " +
        fastest(r) +
        " min</p><small>" +
        esc(
          r.dishes
            .map((d) => d.name)
            .slice(0, 3)
            .join(" · "),
        ) +
        "</small>";
      const btn = document.createElement("button");
      btn.textContent = "View menu";
      btn.setAttribute("aria-label", "View menu at " + r.name);
      btn.onclick = () => browseMenu(r.restaurant_id);
      card.append(btn);
      $("browse-list").append(card);
    }
  }
  $("browse-query").oninput = () => {
    clearTimeout(timer);
    const q = $("browse-query").value.trim(),
      seq = ++queryGeneration;
    if (!q) {
      queryResults = results;
      render();
      return;
    }
    $("browse-status").textContent = "Searching…";
    timer = setTimeout(async () => {
      try {
        // Server checks every dish, not just each restaurant's five preview dishes.
        const found = await api("tools/search_restaurants", {
          query: q.slice(0, 120),
        });
        if (generation === browseGeneration && seq === queryGeneration) {
          queryResults = found.restaurants;
          render();
        }
      } catch (e) {
        if (generation === browseGeneration && seq === queryGeneration)
          showCatalogueError(e.message);
      }
    }, 250);
  };
  $("browse-cuisine").onchange = $("browse-sort").onchange = render;
  render();
}
async function browseMenu(id) {
  const generation = ++browseGeneration;
  dialog(
    '<button id="browse-back">← All restaurants</button><h2 id="browse-title">Menu</h2><p id="browse-status" role="status">Loading menu…</p><label>Search this menu<input id="menu-query" placeholder="Find a dish"></label><div id="browse-list" class="catalogue-results"></div>',
    "catalogue",
  );
  $("browse-back").onclick = browseRestaurants;
  let r;
  try {
    r = await api("tools/get_menu", { restaurant_id: id });
  } catch (e) {
    if (generation === browseGeneration) showCatalogueError(e.message);
    return;
  }
  if (generation !== browseGeneration || !$("menu-query")) return;
  $("browse-title").textContent = r.name + " · Menu";
  function render() {
    const query = $("menu-query").value.trim().toLowerCase();
    const rows = r.dishes
      .filter((d) => d.name.toLowerCase().includes(query))
      .sort(
        (a, b) =>
          a.name.localeCompare(b.name) || a.price - b.price || a.eta - b.eta,
      );
    $("browse-list").replaceChildren();
    $("browse-status").textContent = !r.open
      ? "Restaurant is closed."
      : rows.length +
        " dishes · compare listed prices, prep times and allergens";
    for (const d of rows) {
      const row = document.createElement("article");
      row.className = "restaurant-card menu-item";
      const info = document.createElement("div");
      const h = document.createElement("h3");
      h.textContent = d.name;
      const p = document.createElement("p");
      p.textContent =
        "₹" +
        d.price +
        " · " +
        d.eta +
        " min · " +
        (d.veg
          ? d.jain
            ? "Jain-friendly"
            : "Veg"
          : d.egg
            ? "Egg"
            : "Non-veg") +
        " · Spice " +
        d.spice +
        "/5";
      const detail = document.createElement("small");
      detail.textContent =
        "Prep " +
        d.prep_minutes +
        " min · ★ " +
        d.rating +
        " · " +
        (d.allergens.length
          ? "Listed allergens: " + d.allergens.join(", ")
          : "No listed allergens");
      if (r.dishes.filter((x) => x.name === d.name).length > 1)
        detail.textContent += " · Item " + d.dish_id;
      info.append(h, p, detail);
      const btn = document.createElement("button");
      btn.textContent = "+ Add";
      btn.setAttribute(
        "aria-label",
        "Add " +
          d.name +
          " for ₹" +
          d.price +
          ", " +
          d.eta +
          " min (" +
          d.dish_id +
          ")",
      );
      btn.disabled = !r.open;
      btn.onclick = async () => {
        if (busy) return;
        busy = true;
        btn.disabled = true;
        try {
          const updated = await api("tools/add_to_cart", {
            dish_id: d.dish_id,
            quantity: 1,
          });
          state(await api("profile"));
          await refresh();
          disableConfirmation();
          cartNotice(d.name + " added. Review order when ready.");
          if (generation === browseGeneration && $("browse-status")) {
            $("browse-status").classList.remove("problem");
            $("browse-status").textContent =
              d.name + " added · cart total ₹" + updated.total;
          }
        } catch (e) {
          if (generation === browseGeneration) showCatalogueError(e.message);
        } finally {
          busy = false;
          btn.disabled = false;
        }
      };
      row.append(info, btn);
      $("browse-list").append(row);
    }
  }
  $("menu-query").oninput = render;
  render();
}
function settings() {
  const field = (label, key, value, type = "text") =>
    "<label>" +
    label +
    '<input type="' +
    type +
    '" name="' +
    key +
    '" value="' +
    esc(value) +
    '"' +
    (key === "allergens" ? "" : " required") +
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
          (v === profile[key] ? "selected" : "") +
          ">" +
          esc(v) +
          "</option>",
      )
      .join("") +
    "</select></label>";
  dialog(
    '<h2>Your preferences</h2><form id="settings">' +
      select("City", "city", config.cities) +
      field("Address", "address", profile.address) +
      "<small>For a precise location, use Area @ latitude,longitude. Other addresses use a city-centre ETA.</small>" +
      select("Diet", "diet", ["veg", "nonveg", "jain", "eggetarian"]) +
      field(
        "Allergens, comma separated",
        "allergens",
        profile.allergens.join(", "),
      ) +
      field("Budget in ₹", "budget", profile.budget, "number") +
      '<small>Saving resets chat-only restrictions and clears your cart. Allergen tags cannot verify kitchen cross-contact or unlisted ingredients.</small><p id="error" role="alert"></p><button class="primary">Save and reset cart</button></form>' +
      (profile.email
        ? "<p>" + esc(profile.email) + "</p>"
        : '<p><a href="/login?switch=1">Log in</a> · <a href="/signup?switch=1">Sign up</a></p>') +
      '<button id="logout">Log out</button>',
  );
  $("logout").onclick = async () => {
    await api("logout", {});
    location.replace("/login");
  };
  $("settings").onsubmit = async (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.target));
    data.budget = Number(data.budget);
    data.allergens = data.allergens
      .split(",")
      .map((a) => a.trim())
      .filter(Boolean);
    try {
      state(await api("profile", data, "PUT"));
      $("modal").close();
      reset();
      await refresh();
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
          const error = document.createElement("p");
          error.setAttribute("role", "alert");
          error.className = "cart-notice problem";
          error.textContent = e.message;
          b.after(error);
        }
      }),
  );
};
$("closeBtn").onclick = () => {
  ++browseGeneration;
  $("modal").close();
};
$("modal").addEventListener("close", () => {
  ++browseGeneration;
});
$("edit").onclick =
  $("account").onclick =
  $("locationBtn").onclick =
    () => settings();
const mobile = matchMedia("(max-width: 900px)");
function toggleCart(open) {
  if (aside.classList.contains("show") === open) return;
  aside.classList.toggle("show", open);
  $("cartBtn").setAttribute("aria-expanded", String(open));
  for (const region of document.querySelectorAll("header, main > section"))
    region.inert = open;
  if (open) $("hideCart").focus();
  else if (mobile.matches) $("cartBtn").focus();
}
$("cartBtn").onclick = () => toggleCart(true);
$("hideCart").onclick = () => toggleCart(false);
mobile.addEventListener("change", () => toggleCart(false));
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !$("modal").open) toggleCart(false);
});
$("sound").onclick = () => {
  voice = !voice;
  $("sound").innerHTML =
    '<i data-lucide="' + (voice ? "volume-2" : "volume-x") + '"></i>';
  icons();
  if (!voice) window.speechSynthesis?.cancel();
};
const mic = $("mic");
let recording = null;
const voiceStatus = (text) => {
  $("voice-status").textContent = text;
};
function micState(active) {
  mic.setAttribute("aria-pressed", String(active));
  mic.setAttribute(
    "aria-label",
    active ? "Stop and transcribe" : "Use microphone",
  );
}
function endRecording(clip, upload) {
  clip.upload = upload;
  clearTimeout(clip.timer);
  if (clip.recorder.state !== "inactive") clip.recorder.stop();
  clip.stream.getTracks().forEach((track) => track.stop());
  micState(false);
  mic.disabled = true;
}
mic.onclick = async () => {
  if (recording) {
    voiceStatus("Transcribing your recording…");
    endRecording(recording, true);
    return;
  }
  if (!config?.voiceTranscription)
    return voiceStatus(
      "Voice transcription is unavailable. You can still type.",
    );
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder)
    return voiceStatus(
      "This browser can’t record audio here. Try Chrome or type instead.",
    );
  let stream;
  mic.disabled = true;
  voiceStatus("Waiting for microphone access…");
  try {
    const mimeType = [
      "audio/webm;codecs=opus",
      "audio/mp4",
      "audio/ogg;codecs=opus",
    ].find((type) => MediaRecorder.isTypeSupported(type));
    if (!mimeType) {
      voiceStatus(
        "This browser’s recording format isn’t supported. Try Chrome.",
      );
      return;
    }
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const recorder = new MediaRecorder(stream, {
      mimeType,
      audioBitsPerSecond: 64000,
    });
    const clip = {
      recorder,
      stream,
      audio: [],
      upload: false,
      draft: $("prompt").value,
    };
    recorder.ondataavailable = (e) => {
      if (e.data.size) clip.audio.push(e.data);
    };
    recorder.onerror = () => {
      voiceStatus("The recording failed. Check your mic and try again.");
      endRecording(clip, false);
      recording = null;
      mic.disabled = false;
    };
    recorder.onstop = async () => {
      if (recording !== clip) return;
      try {
        if (!clip.upload) return;
        const blob = new Blob(clip.audio, {
          type: recorder.mimeType || mimeType,
        });
        if (blob.size < 128)
          throw Error(
            "No usable audio was recorded. Try speaking for a few seconds.",
          );
        if (blob.size > 384 * 1024)
          throw Error("Recording is too large. Try a shorter phrase.");
        const response = await fetch("/api/voice/transcribe", {
          method: "POST",
          body: blob,
          signal: AbortSignal.timeout(17000),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || typeof data.text !== "string")
          throw Error(
            data.error ||
              "Couldn’t transcribe that recording. You can still type.",
          );
        const input = $("prompt");
        if (input.value !== clip.draft && input.value.trim()) {
          voiceStatus("Your typed draft was kept. Recorded text: " + data.text);
        } else {
          input.value = data.text;
          input.focus();
          voiceStatus("Transcript ready. Check it, then press Send.");
        }
      } catch (e) {
        voiceStatus(
          e.name === "TimeoutError"
            ? "Transcription timed out. Try again or type instead."
            : e.message,
        );
      } finally {
        clip.audio.length = 0;
        recording = null;
        mic.disabled = false;
      }
    };
    window.speechSynthesis?.cancel();
    recorder.start();
    recording = clip;
    micState(true);
    voiceStatus(
      "Recording… Speak now. Tap the mic again to stop and transcribe.",
    );
    clip.timer = setTimeout(() => {
      voiceStatus(
        "Recording limit reached. Try a shorter phrase and stop within 15 seconds.",
      );
      endRecording(clip, false);
    }, 15000);
  } catch (e) {
    stream?.getTracks().forEach((track) => track.stop());
    voiceStatus(
      e.name === "NotAllowedError"
        ? "Microphone access is blocked. Allow it in site settings or type instead."
        : e.name === "NotFoundError"
          ? "No microphone found. Connect one or type instead."
          : "Couldn’t access the microphone. Check your input device or type instead.",
    );
  } finally {
    if (!recording) mic.disabled = false;
  }
};
window.addEventListener("pagehide", () => {
  if (recording?.recorder.state === "recording") endRecording(recording, false);
});
document.addEventListener("click", (e) => {
  const browse = e.target.closest("[data-browse]");
  if (browse && !busy && profile) {
    toggleCart(false);
    browseRestaurants();
    return;
  }
  const b = e.target.closest("[data-ask]");
  if (b) ask(b.dataset.ask, b.dataset.display || b.dataset.ask);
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
        .join("") ||
        "<p>No dishes fit both profiles and the remaining group budget.</p>"),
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
function configureCataloguePrompts(source) {
  if (source === "synthetic") return;
  const cards = document.querySelectorAll(".cards button");
  // The organizer catalogue has no pizza. Generic browse prompts stay
  // grounded in the current city, saved diet, allergies and budget.
  cards[0].dataset.ask = "Show me something spicy under ₹300";
  cards[0].innerHTML =
    'Spicy picks<br>under ₹300<i data-lucide="arrow-up-right"></i><div class="art rice"></div>';
  cards[1].dataset.ask = "Show me something under ₹250";
  cards[1].innerHTML =
    'Budget picks<br>under ₹250<i data-lucide="arrow-up-right"></i><div class="budget-art" aria-hidden="true"></div>';
  cards[2].dataset.ask = "Show me something mild";
  cards[2].innerHTML =
    'Something<br>mild<i data-lucide="arrow-up-right"></i><div class="art salad"></div>';
  icons();
}
async function start() {
  icons();
  config = await api("config");
  configureCataloguePrompts(config.source);
  $("voice-disclosure").hidden = !config.voiceTranscription;
  if (config.modelProvider === "groq") {
    const notice = document.createElement("p");
    notice.className = "model-notice";
    notice.textContent =
      "Some requests are sent to Groq for interpretation. Don’t enter private information in chat; use the profile settings for dietary preferences.";
    $("welcome").append(notice);
  }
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
  profile = await api("profile");
  state(profile);
  await refresh();
  events = new AbortController();
  watch();
  const group = location.hash || sessionStorage.getItem("twiggyGroup") || "";
  sessionStorage.removeItem("twiggyGroup");
  if (/^#group=[a-f0-9]{64}$/.test(group)) await join(group.slice(7));
}
start().catch((e) => bubble(e.message));
