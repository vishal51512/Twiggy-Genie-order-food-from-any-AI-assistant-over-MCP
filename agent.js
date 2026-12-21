const numbers = { one: 1, two: 2, three: 3, four: 4, five: 5, ek: 1, do: 2 };
function constraints(t) {
  const f = {};
  const price = t.match(
    /(?:under|below|within|budget(?: of)?|max|up to|less than|₹|rs\.?|inr)\s*₹?\s*(\d+)(?!\d|\s*min)/,
  );
  if (price)
    f.max_price = Math.max(
      0,
      +price[1] - Number(/under|below|less than/.test(price[0])),
    );
  const eta = t.match(/(\d+)\s*(?:min|minute)/);
  if (eta) f.max_eta = +eta[1];
  if (/less spicy|mild|not spicy|kam teekha/.test(t)) f.max_spice = 1;
  else if (/no spice|non.spicy|zero spice/.test(t)) f.max_spice = 0;
  else if (/spicy|hot|teekha|tikha/.test(t)) f.min_spice = 3;
  if (/jain/.test(t)) f.diet = "jain";
  else if (/eggetarian/.test(t)) f.diet = "eggetarian";
  else if (/\bveg(?:etarian)?\b/.test(t) && !t.includes("non")) f.veg = true;
  if (/no |without|allerg|free|avoid|nahi/.test(t))
    f.exclude_allergens =
      t.match(
        /peanut|groundnut|tree nut|nut|soy|dairy|milk|egg|gluten|wheat|cashew|shellfish|fish|sesame|prawn/g,
      ) || [];
  const rating = t.match(/(\d(?:\.\d)?)\s*(?:star|\+|rating)/);
  if (rating) f.min_rating = +rating[1];
  return f;
}
const terms =
  /\b(?:peanut|biryani|paneer|tikka|masala|butter|chicken|dosa|pizza|margherita|pasta|dal|naan|pulao|avocado|chickpea|salad|rice|roll|sandwich|burger|idli|cake|coffee|tea|samosa|momos|noodles|fries|egg|tofu|sushi|fish|prawn|curry|chutney|gulab jamun|ice cream|chinese|italian|north indian|south indian|healthy|dessert|asian|thai|street food|american|family|mini|large|farmhouse|chilli|garlic|hakka|meghana)\b/g;
export async function chat(message, s, call, emit, p) {
  const t = message
      .toLowerCase()
      .replace(/([0-9]),(?=[0-9]{3})/g, "$1")
      .replaceAll("biriyani", "biryani")
      .replaceAll("biryaniyan", "biryani")
      .trim()
      .replace(/[.!?]+$/, ""),
    pending = s.pending;
  s.pending = null;
  if (
    /^(yes|yes please|yes place (it|the order)|haan|ha|confirm|place order|go ahead)$/.test(
      t,
    )
  ) {
    if (!pending)
      return "Please review your cart first. Shall I show a preview? Type “preview”.";
    const r = await call("place_order", pending);
    if (r.requires_second_confirmation) {
      s.pending = { ...pending, second_confirmation: true };
      return (
        "This order costs ₹" +
        r.total +
        ", above ₹2,000. Say yes again to confirm this purchase."
      );
    }
    emit({ order: r });
    s.filters = {};
    s.waiting = false;
    return (
      "Order placed at " +
      r.restaurant +
      " for ₹" +
      r.total +
      ". I’ll keep you updated here."
    );
  }
  if (/^(no|no thanks|nahi|stop|never mind)$/.test(t))
    return "Okay, I haven’t placed anything. Your cart is unchanged.";
  if (/^cancel( my| the| latest)? order/.test(t)) {
    await call("cancel_order");
    return "Your latest order was cancelled.";
  }
  if (/track|where.*order|status/.test(t)) {
    const o = await call("track_order");
    return o.restaurant + " · " + o.status.replaceAll("_", " ");
  }
  const review = async () => {
    const { confirmation_id, ...summary } = await call("preview_order");
    s.pending = { confirmation_id };
    emit({ preview: summary });
    return (
      "Your total is ₹" +
      summary.total +
      ". Deliver to " +
      summary.address +
      ", " +
      summary.city +
      "? Say yes to place the order."
    );
  };
  if (
    /^(preview|checkout|check out|show cart|view cart|my cart|review cart)$/.test(
      t,
    )
  )
    return review();
  if (/^reset chat$|^new chat$/.test(t)) {
    s.filters = {};
    s.waiting = false;
    return "What are you craving?";
  }
  if (/\bor\b/.test(t)) return "Which of those dishes would you prefer?";
  const swap = /swap|replace|instead|less spicy|make it milder/.test(t),
    remove = /remove|delete|clear cart/.test(t);
  const count = t.match(
    /\b(\d+|one|two|three|four|five|ek|do)\b(?!\s*(?:min|star|rating|rupee))/,
  )?.[1];
  const quantity =
    count &&
    !/under|below|₹|budget|max|within|less than|up to|rs\b|inr|\d\.\d/.test(
      t.slice(0, t.indexOf(count) + count.length),
    )
      ? numbers[count] || Number(count)
      : 1;
  const edit = /make (?:it|that)|change quantity|double it/.test(t) && !swap;
  let cart = await call("view_cart"),
    old;
  if (remove || swap || edit) {
    const target = t.split(/ for | with | to /)[0].match(terms) || [];
    const matches = cart.items.filter((d) =>
      target.every((w) => d.name.toLowerCase().includes(w)),
    );
    if (t.includes("clear cart")) {
      for (const d of cart.items)
        await call("add_to_cart", { dish_id: d.dish_id, quantity: 0 });
      return "Your cart is empty.";
    }
    if (matches.length !== 1) return "Which dish in your cart should I change?";
    old = matches[0];
    if (remove || edit) {
      const q = remove ? 0 : t.includes("double") ? old.quantity * 2 : quantity;
      if (
        s.filters?.max_price != null &&
        cart.total + (q - old.quantity) * old.price > s.filters.max_price
      )
        return "That exceeds your requested budget. Would you like a cheaper option?";
      cart = await call("add_to_cart", {
        dish_id: old.dish_id,
        mode: "set",
        quantity: q,
      });
      return cart.items.length ? review() : "Your cart is empty.";
    }
  }
  if (/usual|reorder|same as last/.test(t)) {
    const o = await call("track_order");
    if (o.status === "CANCELLED" || cart.items.length)
      return "Please start with an empty cart and a previous active or delivered order.";
    for (const d of o.items)
      await call("add_to_cart", { dish_id: d.dish_id, quantity: d.quantity });
    return review();
  }
  const f = {
    ...(cart.items.length || s.waiting ? s.filters : {}),
    ...constraints(t),
  };
  if (f.max_spice != null && constraints(t).max_spice != null)
    delete f.min_spice;
  if (constraints(t).min_spice) delete f.max_spice;
  const q = old?.quantity || quantity;
  const remaining =
    (f.max_price ?? p.budget) - cart.total + (old ? old.price * q : 0);
  let phrase = swap ? t.split(/ for | with /).at(-1) : t;
  phrase = phrase
    .replace(
      /(?:no|without|avoid|allergic to) (egg|fish|prawn|peanut)s?|egg.free/g,
      "",
    )
    .replace(/eggs\b/g, "egg")
    .replace(/pizzas\b/g, "pizza")
    .replace(/dosas\b/g, "dosa")
    .replace(/salads\b/g, "salad");
  const words = phrase.match(terms) || [];
  if (swap && !words.length && old.name.includes("Paneer"))
    words.push("paneer");
  if (/no chicken|without chicken|no meat/.test(t)) f.veg = true;
  if (/vegan|keto|halal|kosher/.test(t))
    return "I can’t verify that dietary requirement from this menu. Nothing was added.";
  if (
    !words.length &&
    !swap &&
    !/spicy|teekha|tikha|surprise|recommend|suggest|quick|mild|something under|cheapest/.test(
      t,
    )
  ) {
    s.filters = f;
    s.waiting = true;
    return "What would you like to eat — biryani, pizza or a salad?";
  }
  s.filters = f;
  s.waiting = false;
  const filter = {
    ...f,
    max_price: Math.max(0, Math.floor(remaining / q)),
    ...(words.length ? { query: words.join(" ") } : {}),
  };
  const options = cart.items.length
    ? [
        await call("get_menu", {
          ...filter,
          restaurant_id: cart.items[0].restaurant_id,
        }),
      ]
    : (await call("search_restaurants", filter)).restaurants;
  const choices = options
    .flatMap((r) =>
      r.dishes.filter((d) =>
        words.every(
          (w) =>
            (r.cuisine + " " + d.name).toLowerCase().includes(w) ||
            w === "meghana",
        ),
      ),
    )
    .filter(
      (d) =>
        d.dish_id !== old?.dish_id &&
        (!/less spicy/.test(t) || d.spice < old.spice) &&
        (!/chicken|fish|prawn|non.veg/.test(t) || (!d.veg && !d.egg)),
    );
  choices.sort((a, b) =>
    /cheap/.test(t)
      ? a.price - b.price
      : /quick|fast/.test(t)
        ? a.eta - b.eta
        : b.rating - a.rating,
  );
  if (!choices.length)
    return (
      "No matching dish fits your preferences" +
      (cart.items.length ? " at " + cart.restaurant : "") +
      ". Would you like another dish?"
    );
  const chosen = choices[0];
  await call("add_to_cart", {
    dish_id: chosen.dish_id,
    quantity: q,
    ...(old ? { replace_id: old.dish_id } : {}),
  });
  return review();
}
