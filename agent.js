import { safe, supportedAllergen } from "./allergens.js";
import {
  parsePreferences,
  stripExcludedPhrases,
  matchesDislike,
  CROSS_CONTACT,
} from "./preferences.js";
import { plan, planCraving, planRestaurants } from "./planner.js";
import {
  inferCraving,
  inferMixedCraving,
  rankCravings,
  rankMixedCravings,
} from "./cravings.js";

const numbers = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  ek: 1,
  do: 2,
  teen: 3,
};
function quantity(t) {
  const clean = t.replace(
    /(?:under|below|within|budget(?: of)?|max|up to|less than|₹|rs\.?|inr)\s*₹?\s*\d+|\d+(?:\.\d+)?\s*(?:min|star|rating|rupee|rs|\+)/g,
    "",
  );
  const word = clean.match(
    /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|ek|teen)\b|\bdo\b(?! you| i| not| we)/,
  )?.[0];
  return word ? (numbers[word] ?? Number(word)) : undefined;
}
function constraints(t) {
  const f = {};
  const price =
    t.match(
      /(?:under|below|within|budget(?: of)?|max|up to|less than|₹|rs\.?|inr)\s*₹?\s*(\d+)(?!\d|\s*[- ]?\s*min)/,
    ) || t.match(/(\d+)\s*(?:rupees|rs|ke andar)/);
  if (price)
    f.max_price = Math.max(
      0,
      +price[1] - Number(/under|below|less than/.test(price[0])),
    );
  const eta = t.match(/(\d+)\s*[- ]?\s*min/);
  if (eta) f.max_eta = +eta[1];
  if (/less spicy|mild|not spicy|milder/.test(t)) f.max_spice = 1;
  else if (/no spice|non.spicy|zero spice/.test(t)) f.max_spice = 0;
  else if (/spicy|\bhot\b/.test(t)) f.min_spice = 3;
  if (/jain/.test(t)) f.diet = "jain";
  else if (/eggetarian/.test(t)) f.diet = "eggetarian";
  else if (
    /\bveg(?:etarian)?\b|no chicken|without chicken|no meat/.test(t) &&
    !/non[ -]?veg/.test(t)
  )
    f.veg = true;
  const avoid =
    /\b(?:peanuts?|groundnuts?|moongphali|tree[ -]?nuts?|nuts?|soy(?:a|beans?)?|dairy|milk|eggs?|gluten|wheat|cashews?|shellfish|seafood|fish|sesame|prawns?|shrimp|almonds?|walnuts?|lactose)\b/g;
  if (
    /no |without|allerg|intoleran|sensitive to|free|avoid|nahi|don't want|can't have|cannot have/.test(
      t,
    )
  )
    f.exclude_allergens = t.match(avoid) || [];
  const rating =
    t.match(/(\d(?:\.\d)?)\s*(?:star|\+|rating)/) ||
    t.match(/rated? (?:above )?(\d(?:\.\d)?)/);
  if (rating) f.min_rating = +rating[1];
  return f;
}
function merge(previous, now) {
  const f = { ...previous, ...now };
  if (previous?.exclude_allergens)
    f.exclude_allergens = [
      ...new Set([
        ...previous.exclude_allergens,
        ...(now.exclude_allergens || []),
      ]),
    ];
  if (now.max_spice != null) delete f.min_spice;
  if (now.min_spice != null) delete f.max_spice;
  return f;
}
const terms =
  /\b(?:peanut|mutton|beef|pork|lamb|chikki|biryani|paneer|tikka|masala|butter|chicken|dosa|pizza|margherita|pasta|dal|naan|pulao|avocado|chickpea|salad|rice|roll|sandwich|burger|idli|cake|coffee|tea|samosa|momos|noodles|fries|egg|tofu|sushi|fish|prawn|curry|chutney|gulab jamun|ice cream|chinese|italian|north indian|south indian|healthy|dessert|asian|thai|street food|american|family|mini|large|farmhouse|chilli|garlic|hakka|meghana|pav bhaji|vada pav|bhel puri|kaju katli|fruit bowl|pad thai|kung pao|mango|chocolate|plain|dum|fried|tadka)\b/g;
function keywords(t) {
  return (
    stripExcludedPhrases(t)
      .replace(
        /(?:no|without|avoid|allergic to) (egg|fish|chicken|prawn|peanut)s?|(?:egg|peanut)[ -]free/g,
        "",
      )
      .replace(
        /(egg|pizza|dosa|burger|biryani|idli|salad|coffee|tea|samosa|naan|roll|cake)s\b/g,
        "$1",
      )
      .match(terms) || []
  );
}
function compatible(cart, f) {
  return (
    cart.total <= (f.max_price ?? Infinity) &&
    cart.items.every(
      (d) =>
        safe(d, f.diet || "nonveg", f.exclude_allergens || []) &&
        (!f.veg || d.veg) &&
        d.eta <= (f.max_eta ?? Infinity) &&
        d.spice >= (f.min_spice ?? 0) &&
        d.spice <= (f.max_spice ?? 5) &&
        d.rating >= (f.min_rating ?? 0),
    )
  );
}
function selection(d) {
  return { dish_id: d.dish_id, quantity: d.quantity };
}
const clarification =
  "What would you like to eat — a rice dish, a snack or dessert?";
const noMatch =
  "I couldn’t find a match within those limits. Which other dish would you like?";
const over =
  "That would exceed your budget. Which lower-priced dish would you like?";
function pList(d, i) {
  return (
    i +
    1 +
    ". " +
    d.name +
    " from " +
    d.restaurant +
    " · ₹" +
    d.price +
    " · " +
    d.eta +
    " min (" +
    d.reason +
    ")"
  );
}
export async function chat(
  message,
  s,
  call,
  emit,
  p,
  persistPolicy = async () => p.orderPolicy || {},
) {
  let t = message
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(
      /\b(?:i )?(?:can'?t|cannot|can not|do not|don'?t|never) (?:have|consume|eat|tolerate)\s+/g,
      "without ",
    )
    .replace(/\b(?:at most|no more than|not more than)\b/g, "within")
    .replace(/([0-9]),(?=[0-9]{3})/g, "$1")
    .replace(/\b(?:teekh|tikh)[aei]\b/g, "spicy")
    .replace(/\bkam spicy\b/g, "mild")
    .replace(/\b(?:bina|bagair) (\w+)(?: ke)?\b/g, "without $1")
    .replace(
      /\b(peanuts?|milk|dairy|eggs?|chicken|meat|gluten|nuts?) (?:nahi|mat dalna)\b/g,
      "no $1",
    )
    .replace(/\b(sasta|sasti|saste)\b/g, "cheapest")
    .replace(/\b(jaldi|fatafat)\b/g, "quick")
    .replace(/\b(\d+) (?:rupaye|rupees|rs) ke andar\b/g, "within ₹$1")
    .replace(
      /\b(?:meat[ -]?free|(?:no|without|avoid) (?:meat|non[ -]?veg(?:etarian)?))\b/g,
      "vegetarian",
    )
    .replaceAll("biriyani", "biryani")
    .replaceAll("biryaniyan", "biryani")
    .trim()
    .replace(/[.!?]+$/, "");
  const {
    pending,
    options,
    editRequest,
    craving: previousCraving,
    restaurantOptions,
    menuOptions,
    discovery: previousDiscovery,
  } = s;
  s.discovery = null;
  s.craving = null;
  s.editRequest = null;
  s.pending = null;
  s.options = null;
  s.restaurantOptions = null;
  s.menuOptions = null;
  if (
    /^(yes|yes please|yes,? place (it|the order|order)|haan|ha|confirm|go ahead)$/.test(
      t,
    )
  ) {
    if (!pending) return "Please ask for a preview before confirming.";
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
    s.selectedRestaurant = null;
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
  if (/^(no|no thanks|nahi|stop|never mind|cancel)$/.test(t))
    return "Okay, I haven’t placed anything. Your cart is unchanged.";
  if (/^(?:please )?cancel( my| the| latest)? order(?: please)?$/.test(t)) {
    await call("cancel_order");
    return "Your latest order was cancelled.";
  }
  if (/track|where.*order|status/.test(t)) {
    const o = await call("track_order");
    return o.restaurant + " · " + o.status.replaceAll("_", " ");
  }
  if (/^(reset chat|new chat)$/.test(t)) {
    s.selectedRestaurant = null;
    s.picky = null;
    s.filters = await persistPolicy({}, "reset-if-empty");
    s.waiting = false;
    return "What are you craving?";
  }
  const review = async () => {
    let preview;
    try {
      preview = await call("preview_order");
    } catch (e) {
      if (/active order|diet, allergy/i.test(e.message))
        return "The cart conflicts with your requested limits. Which item should I change?";
      throw e;
    }
    const { confirmation_id, ...summary } = preview;
    if (!compatible(summary, merge(p.orderPolicy || {}, s.filters || {})))
      return "The cart conflicts with your requested limits. Which item should I change?";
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
    /^(preview|checkout|check out|show cart|view cart|my cart|review cart|place order)$/.test(
      t,
    )
  )
    return review();
  if (/\b(?:do not|don.t|never) (?:order|buy|place|add)\b/.test(t))
    return "I haven’t changed your cart or placed anything.";
  if (
    editRequest &&
    keywords(t).length &&
    !/swap|replace|instead|remove|delete|add|order|make it/.test(t)
  ) {
    t = editRequest + " " + t;
  }
  const picky = parsePreferences(t);
  const dislikes = [
    ...new Set([...(s.picky?.dislikes || []), ...picky.dislikes]),
  ];
  s.picky = { dislikes };
  t = picky.cleaned;
  const requested = constraints(t);
  if (picky.dislikes.length && !t.replace(/[\s,.!?]/g, ""))
    return (
      "I’ll avoid dish names mentioning " +
      dislikes.join(", ") +
      " in this chat. The catalogue has no full ingredient list, so I cannot verify their absence. What would you like to eat?"
    );
  const unknown = picky.strict.filter(
    (x) => !supportedAllergen(x) && !["meat", "chicken"].includes(x),
  );
  const unsupportedDiet = t.match(/\b(?:vegan|keto|halal|kosher)\b/)?.[0];
  const sugarRequired =
    /\b(?:sugar[ -]?free|no (?:added )?sugar|diabetic[ -]?friendly)\b/.test(t);
  const unverified = [
    ...unknown,
    ...(picky.guarantee ? [CROSS_CONTACT] : []),
    ...(unsupportedDiet ? [unsupportedDiet + " verification required"] : []),
    ...(sugarRequired ? ["sugar-free verification required"] : []),
  ];
  const strictAllergens = picky.strict.filter(supportedAllergen);
  if (strictAllergens.length || unverified.length)
    requested.exclude_allergens = [
      ...new Set([
        ...(requested.exclude_allergens || []),
        ...strictAllergens,
        ...unverified,
      ]),
    ];
  const personalUpdate = Object.fromEntries(
    ["diet", "veg", "exclude_allergens"]
      .filter((k) => requested[k] !== undefined)
      .map((k) => [k, requested[k]]),
  );
  if (Object.keys(personalUpdate).length)
    p.orderPolicy = await persistPolicy(personalUpdate, "personal");
  if (sugarRequired)
    return "The menu doesn’t list verified sugar or nutrition information. I can’t confirm that requirement. Nothing was added. Edit preferences to change this strict restriction.";
  if (unsupportedDiet)
    return "I can’t verify that dietary requirement from this menu. Nothing was added. Edit preferences to change this strict restriction.";
  if (picky.guarantee)
    return "I’ve recorded your declared allergy, but the catalogue cannot verify kitchen cross-contact or guarantee allergy safety. I won't recommend or add food under that strict guarantee. Check with the restaurant directly. Edit preferences to change this restriction.";
  if (unknown.length)
    return (
      "I can’t verify the absence of " +
      unknown.join(", ") +
      " because the catalogue has no full ingredient list or customization data." +
      (picky.oil ? " Oil content is not recorded either." : "") +
      " I’ve kept that strict restriction and will not add food. Edit preferences if it was only a taste preference."
    );
  if (picky.oil || picky.nutrition) {
    s.discovery = previousDiscovery;
    return (
      "The catalogue doesn’t list " +
      (picky.oil
        ? "oil content or cooking methods"
        : "verified nutrition values") +
      ". I can’t verify that preference. Would you like a different flavor or texture while keeping your existing limits? Nothing was added."
    );
  }
  let cart = await call("view_cart");
  const blocked = [
    ...(p.allergens || []),
    ...(p.orderPolicy?.exclude_allergens || []),
  ].filter((x) => !supportedAllergen(x));
  if (blocked.length && !/^(?:clear (?:my )?cart|remove |delete )/.test(t))
    return (
      "A strict restriction (" +
      [...new Set(blocked)].join(", ") +
      ") cannot be verified from the catalogue. Nothing was added. Edit preferences to change that restriction."
    );
  if (
    requested.max_price === 0 &&
    !/\b(?:remove|delete|clear|cancel)\b/.test(t)
  ) {
    s.discovery = {
      choices: [],
      filters: requested,
      craving: previousDiscovery?.craving || null,
    };
    return "No positive-priced meal can fit that budget or your dietary limits. Nothing was added. You can change the budget explicitly if you want.";
  }
  const personal = Object.fromEntries(
    ["diet", "veg", "exclude_allergens"]
      .filter((k) => requested[k] !== undefined)
      .map((k) => [k, requested[k]]),
  );
  if (Object.keys(personal).length) {
    s.filters = merge(s.filters || {}, p.orderPolicy);
  }
  // A craving is a recommendation, not an instruction to re-price or edit
  // an existing basket. Keep discovery filters separate from checkout limits.
  // Personal dietary/allergy restrictions still apply to both scopes.
  const pickDiscovery = t.match(
    /^(?:choose suggestion|add suggestion) ([a-z0-9_.-]+)$/,
  );
  const discoveryOrdinal = t.match(
    /^(?:add |get |order |i want )?(?:the )?(first|second|third|1|2|3)(?: one)?$/,
  )?.[1];
  if (pickDiscovery || (previousDiscovery && discoveryOrdinal)) {
    if (t.startsWith("add suggestion")) s.discovery = previousDiscovery;
    const dish = pickDiscovery
      ? previousDiscovery?.choices?.find(
          (d) => d.dish_id.toLowerCase() === pickDiscovery[1],
        )
      : previousDiscovery?.choices?.[
          ({ first: 1, second: 2, third: 3 }[discoveryOrdinal] ??
            Number(discoveryOrdinal)) - 1
        ];
    if (!dish)
      return "Please request fresh recommendations before selecting a dish.";
    if (cart.items.length && cart.items[0].restaurant_id !== dish.restaurant_id)
      return (
        "That dish is from " +
        dish.restaurant +
        ". Your current cart is from " +
        cart.restaurant +
        ". Clear your cart first if you want to switch. I haven’t changed anything."
      );
    const menu = await call("get_menu", {
      ...previousDiscovery.lookup,
      restaurant_id: dish.restaurant_id,
    });
    const current =
      menu.open && menu.dishes.find((d) => d.dish_id === dish.dish_id);
    if (!current)
      return "That dish is no longer available within your limits. Nothing was added.";
    const basket = merge(s.filters || {}, p.orderPolicy || {});
    // Choosing from an empty basket adopts the current search's explicit
    // constraints only at selection time; browsing alone never changes policy.
    const selectionLimits = !cart.items.length
      ? merge(basket, previousDiscovery.filters || {})
      : basket;
    const total = cart.total + current.price;
    if (
      total > p.budget ||
      !compatible({ total, items: [...cart.items, current] }, selectionLimits)
    )
      return "Adding that dish would conflict with your existing cart limits. Nothing was added.";
    const activeLimits = Object.fromEntries(
      Object.entries(selectionLimits).filter(([k]) =>
        [
          "max_price",
          "max_eta",
          "min_spice",
          "max_spice",
          "min_rating",
          "diet",
          "veg",
          "exclude_allergens",
        ].includes(k),
      ),
    );
    if (Object.keys(activeLimits).length)
      p.orderPolicy = await persistPolicy(activeLimits, "basket");
    s.filters = activeLimits;
    await call("add_to_cart", { dish_id: dish.dish_id, quantity: 1 });
    s.waiting = false;
    if (t.startsWith("add suggestion")) {
      s.discovery = previousDiscovery;
      return (
        current.name +
        " added to your cart. Keep browsing or select Review order when you're ready."
      );
    }
    return review();
  }
  // Only explicit follow-ups carry the previous search. New independent
  // cravings remain independent even when a cart has already been started.
  const readOnly =
    !/\b(?:add|order|buy|remove|swap|replace|quantity|cart|cancel)\b/.test(t);
  const alternateRestaurant =
    /\b(?:different|another|other) restaurants?\b/.test(t);
  const referenceSearch =
    /\b(?:similar|same (?:budget|limits?|delivery|price)|keep (?:my |the )?(?:original|previous|same)|original (?:budget|limits?)|other options|more options|something else|show (?:me )?alternatives|try alternatives)\b/.test(
      t,
    );
  const discoveryRefinement = Boolean(
    previousDiscovery &&
    readOnly &&
    (alternateRestaurant ||
      referenceSearch ||
      /^(?:(?:can you )?make (?:it|that) (?:more |less )?(?:creamy|fruity|lighter|light|sweet|milder|spicier|cheaper|crunchy|crispy)|(?:more |less |only )?(?:creamy|fruity|lighter|light|sweet|milder|spicier|cheaper|crunchy|crispy)|within |under |below |\d+\s*min)/.test(
        t,
      ) ||
      /^(?:i prefer |what about |how about |can you show me |show me )(?:north indian|south indian|chinese|italian|thai|asian|street food|american)\b/.test(
        t,
      )),
  );
  const namedBrowse =
    readOnly &&
    /\b(?:show|find|recommend|suggest|browse|looking for|prefer)\b/.test(t) &&
    /\b(?:options|dishes|food|meal|cuisine)\b/.test(t) &&
    !/\b(?:restaurants?|menu)\b/.test(t);
  const inferredMixed = inferMixedCraving(t);
  const genericCraving = inferCraving(
    t,
    previousDiscovery?.craving || previousCraving,
    keywords(t).some(
      (w) =>
        ![
          "dessert",
          "healthy",
          "mango",
          "chocolate",
          "plain",
          "fried",
        ].includes(w),
    ),
  );
  const discoveryRequest =
    !/\b(?:add|order|buy|remove|swap|replace|quantity|cart|instead)\b/.test(
      t,
    ) &&
    (discoveryRefinement ||
      namedBrowse ||
      inferredMixed ||
      genericCraving ||
      /\b(?:some ?thing|anything|crav(?:e|ing)|quick (?:vegetarian |veg )?meal|fast meal|recommend dishes|suggest (?:dinner|lunch|breakfast|snack|a meal))\b/.test(
        t,
      ));
  if (discoveryRequest) {
    s.filters = merge(p.orderPolicy || {}, personal);
    const inherited = {};
    for (const key of ["diet", "veg", "exclude_allergens"])
      if (s.filters[key] !== undefined) inherited[key] = s.filters[key];
    const f = merge(
      merge(inherited, discoveryRefinement ? previousDiscovery.filters : {}),
      requested,
    );
    // An item-specific price cap cannot be reduced by the cost of the existing cart.
    const remaining = Math.max(0, p.budget - cart.total);
    const itemCap = Math.min(p.budget, f.max_price ?? Infinity);
    const tasteHint =
      inferCraving(
        t,
        discoveryRefinement ? previousDiscovery.craving : null,
        false,
      ) || (discoveryRefinement ? previousDiscovery.craving : null);
    const mixed = inferredMixed;
    if (mixed?.clarify) {
      s.discovery = {
        choices: [],
        filters: f,
        craving: { taste: "sweet", style: "any" },
      };
      return mixed.clarify + " Nothing was added.";
    }
    const interpreted = tasteHint
      ? await planCraving(message, tasteHint, emit)
      : null;
    const taste = mixed?.labels
      ? mixed.desserts || mixed.labels.includes("sweet")
        ? "sweet"
        : "any"
      : tasteHint?.taste === "any"
        ? interpreted?.taste || "any"
        : tasteHint?.taste;
    const style = /\b(?:show (?:me )?alternatives|try alternatives)\b/.test(t)
      ? "any"
      : tasteHint?.style !== "any"
        ? tasteHint?.style
        : interpreted?.style || "any";
    if (mixed?.labels?.includes("spicy")) delete f.min_spice;
    const sort_by = /quick|fast|\d+\s*min/.test(t)
      ? "eta"
      : /cheap|lowest price/.test(t)
        ? "price"
        : "rating";
    const explicitWords = keywords(t).filter(
      (w) =>
        ![
          "dessert",
          "healthy",
          "mango",
          "chocolate",
          "plain",
          "fried",
        ].includes(w),
    );
    const searchWords = explicitWords.length
      ? explicitWords
      : discoveryRefinement && previousDiscovery.lookup?.query
        ? previousDiscovery.lookup.query.split(/\s+/)
        : [];
    const excludeRestaurants = alternateRestaurant
      ? new Set((previousDiscovery?.choices || []).map((d) => d.restaurant_id))
      : new Set();
    if (
      !mixed &&
      (taste === "any" ||
        (interpreted?.clarify && (!style || style === "any"))) &&
      !searchWords.length
    ) {
      s.discovery = {
        choices: [],
        filters: f,
        craving: taste ? { taste, style: style || "any" } : null,
      };
      return "Are you in the mood for sweet, spicy, or something mild?";
    }
    const filter = {
      ...f,
      ...(searchWords.length && !mixed ? { query: searchWords.join(" ") } : {}),
      max_price: itemCap,
      sort_by,
      ...(mixed?.desserts
        ? { taste: "sweet" }
        : !mixed && taste && taste !== "any"
          ? { taste }
          : {}),
    };
    const rows = (await call("search_restaurants", filter)).restaurants
      .filter((r) => r.open && !excludeRestaurants.has(r.restaurant_id))
      .flatMap((r) =>
        r.dishes.map((d) => ({
          ...d,
          restaurant: r.name,
          cuisine: r.cuisine,
          quantity: 1,
        })),
      )
      .filter((d) => !matchesDislike(d.name, dislikes));
    const dislikeNote = dislikes.length
      ? "\nI’ve hidden dish names mentioning " +
        dislikes.join(", ") +
        ". The catalogue lacks full recipes, so I cannot verify that these ingredients are absent."
      : "";
    const mixedRank = mixed?.labels
      ? rankMixedCravings(rows, mixed.labels, sort_by)
      : null;
    const flavorRank =
      !mixedRank && taste && taste !== "any"
        ? rankCravings(rows, taste, style || "any", sort_by)
        : null;
    let choices = mixedRank
      ? mixedRank.choices
      : flavorRank
        ? flavorRank.options
        : rows
            .sort((a, b) =>
              sort_by === "eta"
                ? a.eta - b.eta
                : sort_by === "price"
                  ? a.price - b.price
                  : b.rating - a.rating,
            )
            .filter((d, i, a) => a.findIndex((x) => x.name === d.name) === i)
            .slice(0, 3)
            .map((d) => ({ ...d, reason: "matching menu option" }));
    if (style === "crunchy" && flavorRank && !flavorRank.styleMatched) {
      s.discovery = {
        choices: [],
        filters: f,
        lookup: filter,
        craving: { taste, style },
      };
      return (
        "I couldn’t find a crunchy option within those limits. Would you like alternatives with a different texture? I’ll keep the same diet, allergies, price and delivery limits." +
        dislikeNote +
        " Nothing was added."
      );
    }
    if (style === "crunchy" && flavorRank?.styleMatched)
      choices = choices.filter((d) => d.match);
    const basket = s.filters || {};
    choices = choices.map((d) => ({
      ...d,
      discovery: true,
      can_add:
        (!cart.items.length ||
          d.restaurant_id === cart.items[0].restaurant_id) &&
        d.price <= remaining &&
        compatible(
          { total: cart.total + d.price, items: [...cart.items, d] },
          basket,
        ),
    }));
    s.discovery = {
      choices,
      filters: f,
      lookup: filter,
      craving: taste ? { taste, style: style || "any" } : null,
    };
    if (!choices.length) {
      const limit =
        f.max_eta != null ? " within " + f.max_eta + " minutes" : "";
      return (
        "I couldn't find a matching dish" +
        limit +
        " in " +
        p.city +
        " within your budget or dietary limits. Your ₹" +
        cart.total +
        " cart is unchanged. Try a different cuisine or explicitly change the price or delivery limit. I will keep your dietary and declared-allergen restrictions." +
        dislikeNote
      );
    }
    emit({ options: choices });
    return (
      (mixedRank && !mixedRank.exact
        ? "I couldn’t find one dish that matches both. Here are separate picks, not a meal combo, in "
        : mixedRank && mixedRank.exact
          ? "These match both parts of your craving in "
          : flavorRank && style && style !== "any" && !flavorRank.styleMatched
            ? "No exact style match, but these fit your other limits in "
            : "Here are matching dishes in ") +
      p.city +
      ":\n" +
      choices.map(pList).join("\n") +
      "\nFiltered by your diet and declared allergens, up to ₹" +
      itemCap +
      " per dish" +
      (f.max_eta != null ? " and " + f.max_eta + " min" : "") +
      ". Allergen tags are catalogue data, not a kitchen safety guarantee." +
      "\nYour current cart is unchanged (₹" +
      remaining +
      " of your saved budget left)." +
      (cart.items.length &&
      choices.some((d) => d.restaurant_id !== cart.items[0].restaurant_id)
        ? " To order from another restaurant, clear your current cart first."
        : "") +
      dislikeNote +
      "\nWhich would you like to explore?"
    );
  }
  const f = merge(
    merge(p.orderPolicy || {}, cart.items.length || s.waiting ? s.filters : {}),
    requested,
  );
  // A rejected edit must not silently restore a previous, looser checkout limit.
  s.filters = f;
  const explicitMutation =
    /\b(?:add|order|buy|make it|make that|change quantity|double it|swap|replace|instead)\b/.test(
      t,
    );
  if (
    explicitMutation &&
    Object.keys(requested).some((k) =>
      ["max_price", "max_eta", "min_spice", "max_spice", "min_rating"].includes(
        k,
      ),
    )
  ) {
    p.orderPolicy = await persistPolicy(requested, "basket");
  }
  const cap = Math.min(p.budget, f.max_price ?? Infinity);
  const wait = (answer) => {
    s.filters = f;
    s.waiting = true;
    return answer;
  };
  if (/\bor\b/.test(t)) return wait("Which of those dishes would you prefer?");
  const add = async (lines, old, reviewNow = true) => {
    if (!lines.length) return noMatch;
    if (
      cart.items.length &&
      lines.some((d) => d.restaurant_id !== cart.items[0].restaurant_id)
    )
      return "This dish is from another restaurant. Clear the current cart before switching. Nothing was added.";
    const total =
      cart.total -
      (old ? old.price * old.quantity : 0) +
      lines.reduce((sum, d) => sum + d.price * d.quantity, 0);
    if (total > cap) return over;
    const candidate = {
      total,
      items: [...cart.items.filter((d) => d !== old), ...lines],
    };
    if (!compatible(candidate, f)) return noMatch;
    if (Object.keys(f).length) p.orderPolicy = await persistPolicy(f, "basket");
    await call("add_to_cart", {
      ...selection(lines[0]),
      ...(old ? { replace_id: old.dish_id } : {}),
      ...(lines.length > 1
        ? { additional: lines.slice(1).map(selection) }
        : {}),
    });
    s.waiting = false;
    s.filters = f;
    if (!reviewNow) {
      s.menuOptions = menuOptions;
      return (
        lines.map((d) => d.name).join(", ") +
        " added to your cart. Keep browsing or select Review order when you're ready."
      );
    }
    return review();
  };
  const ordinal = t.match(
    /^(?:add |get |order |i want )?(?:the )?(first|second|third|1|2|3)(?: one)?$/,
  )?.[1];
  const restaurantOrdinal =
    ordinal ||
    t.match(
      /^(?:select |choose )?(?:the )?(first|second|third|1|2|3)(?: restaurant)$/,
    )?.[1];
  const chosenRestaurant =
    restaurantOptions && restaurantOrdinal
      ? restaurantOptions[
          ({ first: 1, second: 2, third: 3 }[restaurantOrdinal] ??
            Number(restaurantOrdinal)) - 1
        ]
      : null;
  const menuCommand = t.match(
    /^(?:(?:show (?:me )?|view |open |browse )?(?:the )?)?menu(?: (?:of|for|at|from))?(?: (.+))?$/,
  );
  const chooseRestaurant = t.match(/^(?:select|choose|open) restaurant (.+)$/);
  const restaurantRequest =
    /\b(?:restaurants?|places to eat|food places)\b/.test(t) &&
    !/\b(?:add|order|buy|remove|replace|swap|cancel)\b/.test(t);
  const cartRestaurant = cart.items[0]?.restaurant_id;
  const selected = () => cartRestaurant || s.selectedRestaurant;
  const remainingBudget = () => Math.max(0, cap - cart.total);
  const sort_by_restaurant = /cheap|lowest price/.test(t)
    ? "price"
    : /quick|fast|nearest/.test(t)
      ? "eta"
      : "rating";
  const displayMenu = async (rid) => {
    const alternate = Boolean(cartRestaurant && rid !== cartRestaurant);
    let menu;
    try {
      menu = await call("get_menu", {
        ...(alternate ? personal : f),
        max_price: alternate
          ? Math.min(p.budget, requested.max_price ?? Infinity)
          : remainingBudget(),
        restaurant_id: rid,
      });
    } catch (e) {
      if (e.message.includes("Restaurant unavailable"))
        return wait(
          "That restaurant is not available in your city. Try Browse restaurants.",
        );
      throw e;
    }
    if (!menu.open || !menu.dishes.length)
      return wait(
        "No available dishes at that restaurant match your current limits.",
      );
    if (!alternate) s.selectedRestaurant = menu.restaurant_id;
    s.menuOptions = menu.dishes.map((d) => ({
      ...d,
      restaurant: menu.name,
      quantity: 1,
    }));
    emit({ restaurantMenu: { ...menu, dishes: s.menuOptions } });
    return wait(
      menu.name +
        " · " +
        menu.cuisine +
        " · ★ " +
        menu.rating +
        "\nHere are " +
        menu.dishes.length +
        " available dishes within your dietary and budget limits. " +
        (alternate
          ? "Browsing only: clear your current cart before switching restaurants. "
          : "Select a dish to add it to your cart. ") +
        "Nothing has been added.",
    );
  };
  if (chosenRestaurant) return displayMenu(chosenRestaurant.restaurant_id);
  const namedSelection = restaurantOptions?.find(
    (r) =>
      r.name.toLowerCase() ===
      t.replace(/^(?:select |choose |open |i want )/, ""),
  );
  if (namedSelection) return displayMenu(namedSelection.restaurant_id);
  const addMenuDish = t.match(/^add dish (?:to basket )?([a-z0-9_.-]+)$/);
  if (addMenuDish) {
    if (t.startsWith("add dish to basket ")) s.menuOptions = menuOptions;
    const dish = menuOptions?.find(
      (d) => d.dish_id.toLowerCase() === addMenuDish[1],
    );
    return dish
      ? add([dish], undefined, !t.startsWith("add dish to basket "))
      : "Please reopen the restaurant menu and select an available dish.";
  }
  if (menuCommand || chooseRestaurant) {
    const target = (menuCommand?.[1] || chooseRestaurant?.[1] || "").trim();
    if (!target && selected()) return displayMenu(selected());
    if (target) {
      const fromList = restaurantOptions?.find(
        (r) =>
          r.restaurant_id.toLowerCase() === target ||
          r.name.toLowerCase() === target,
      );
      if (fromList) return displayMenu(fromList.restaurant_id);
      // Resolve server-issued IDs or user-entered exact restaurant names only.
      const matches = (
        await call("search_restaurants", {
          ...personal,
          max_price: Math.min(p.budget, requested.max_price ?? Infinity),
        })
      ).restaurants.filter(
        (r) =>
          r.restaurant_id.toLowerCase() === target ||
          r.name.toLowerCase() === target,
      );
      if (matches.length === 1) return displayMenu(matches[0].restaurant_id);
      if (matches.length === 0)
        return wait(
          "I couldn't find an available restaurant with that name and your current limits. Browse restaurants to choose one.",
        );
    }
  }
  if (restaurantRequest || menuCommand || chooseRestaurant) {
    if (!cartRestaurant) s.selectedRestaurant = null;
    const words = keywords(t).filter(
      (word) => !["healthy", "family"].includes(word),
    );
    const desertOnly =
      /\b(?:sweet|dessert|mithai)\b/.test(t) &&
      !/\b(?:spicy|savory|savoury)\b/.test(t);
    const results = (
      await call("search_restaurants", {
        ...personal,
        ...requested,
        max_price: Math.min(p.budget, requested.max_price ?? Infinity),
        sort_by: sort_by_restaurant,
        ...(words.length ? { query: words.join(" ") } : {}),
        ...(desertOnly ? { taste: "sweet" } : {}),
      })
    ).restaurants.filter((r) => r.open && r.dishes.length);
    if (!results.length)
      return wait(
        "No restaurants match those limits in your city. Try a different cuisine or budget.",
      );
    const best = (r) => Math.min(...r.dishes.map((d) => d.price));
    const eta = (r) => Math.min(...r.dishes.map((d) => d.eta));
    results.sort((a, b) =>
      sort_by_restaurant === "price"
        ? best(a) - best(b)
        : sort_by_restaurant === "eta"
          ? eta(a) - eta(b)
          : b.rating - a.rating || eta(a) - eta(b),
    );
    const shortlist = results.slice(0, 10).map((r) => ({
      restaurant_id: r.restaurant_id,
      name: r.name,
      cuisine: r.cuisine,
      rating: r.rating,
      dishes: r.dishes.map((d) => ({
        name: d.name,
        price: d.price,
        eta: d.eta,
      })),
    }));
    const ranked = await planRestaurants(message, shortlist, emit);
    // Fall back to deterministic ranking if the model returns unknown IDs or fails.
    const available = new Map(shortlist.map((r) => [r.restaurant_id, r]));
    const ids = ranked?.restaurant_ids || [];
    const valid = [...new Set(ids)].filter((id) => available.has(id));
    const chosen = [
      ...valid,
      ...shortlist
        .map((r) => r.restaurant_id)
        .filter((id) => !valid.includes(id)),
    ]
      .slice(0, 3)
      .map((id) => available.get(id));
    s.restaurantOptions = chosen;
    emit({
      restaurants: chosen,
      restaurantRanking: valid.length ? "model-assisted" : "catalogue",
    });
    return wait(
      "Here are restaurants matching your request in " +
        p.city +
        ". " +
        chosen.map((r) => r.name + " (" + r.cuisine + ")").join("; ") +
        ". Choose a restaurant to browse its menu. Nothing has been added.",
    );
  }
  if (menuOptions && ordinal) {
    const chosen =
      menuOptions[
        ({ first: 1, second: 2, third: 3 }[ordinal] ?? Number(ordinal)) - 1
      ];
    return chosen ? add([chosen]) : "Which listed item would you like?";
  }
  if (options && ordinal) {
    const chosen =
      options[
        ({ first: 1, second: 2, third: 3 }[ordinal] ?? Number(ordinal)) - 1
      ];
    return chosen ? add([chosen]) : "Which listed item would you like?";
  }
  if (/usual|reorder|same as last/.test(t)) {
    if (cart.items.length)
      return "Your cart already has items. Say “clear cart” before requesting your usual.";
    let o;
    try {
      o = await call("track_order", { skip_cancelled: true });
    } catch (e) {
      if (e.message === "Order not found")
        return "No previous order yet. " + clarification;
      throw e;
    }
    const menu = await call("get_menu", {
      restaurant_id: o.items[0].restaurant_id,
    });
    const lines = o.items.map((item) => ({
      ...menu.dishes.find((d) => d.dish_id === item.dish_id),
      quantity: item.quantity,
    }));
    if (!menu.open || lines.some((d) => !d.dish_id)) return noMatch;
    return add(lines);
  }
  const mixedCraving = inferMixedCraving(t);
  const refiningCraving =
    previousCraving &&
    !cart.items.length &&
    /^(?:can you )?make (?:it|that) (?:more |less )?(?:fruity|fruit.?based|creamy|traditional|chocolatey|lighter|light|crunchy|crispy|sweet|milder|spicier|cheaper)\b/.test(
      t,
    );
  const swap =
    !refiningCraving &&
    (/swap|replace|instead|make it milder/.test(t) ||
      (cart.items.length && /less spicy/.test(t)));
  const remove = /remove|delete|clear (?:my )?cart/.test(t);
  const edit =
    /make (?:it|that)|change quantity|double it/.test(t) &&
    !swap &&
    !refiningCraving;
  let old;
  if (remove || swap || edit) {
    const target = keywords(t.split(/ for | with | to /)[0]);
    const matches = cart.items.filter((d) =>
      target.every((w) => d.name.toLowerCase().includes(w)),
    );
    if (/clear (?:my )?cart/.test(t)) {
      for (const d of cart.items)
        await call("add_to_cart", { dish_id: d.dish_id, quantity: 0 });
      s.filters = await persistPolicy({}, "reset-if-empty");
      s.waiting = false;
      return "Your cart is empty.";
    }
    if (matches.length !== 1) {
      if (matches.length > 1 && (edit || remove)) s.editRequest = t;
      return matches.length === 0
        ? "I couldn’t find that item. Which cart item do you mean?"
        : "Which dish in your cart should I change?";
    }
    old = matches[0];
    if (remove || edit) {
      const q = remove
        ? 0
        : t.includes("double")
          ? old.quantity * 2
          : quantity(t);
      if (q == null || q > 99) return "How many servings would you like?";
      const total = cart.total + (q - old.quantity) * old.price;
      if (q && total > cap) return over;
      if (q && !compatible({ total, items: cart.items }, f))
        return wait(
          "That cart conflicts with your new limits. Which item should I replace?",
        );
      cart = await call("add_to_cart", {
        dish_id: old.dish_id,
        mode: "set",
        quantity: q,
      });
      s.filters = f;
      return cart.items.length ? review() : "Your cart is empty.";
    }
  }
  if (
    mixedCraving &&
    !old &&
    !swap &&
    !remove &&
    (!edit || mixedCraving.clarify)
  ) {
    if (mixedCraving.clarify) {
      s.craving = previousCraving || { taste: "sweet", style: "any" };
      return wait(mixedCraving.clarify + " Nothing was added.");
    }
    if (cap - cart.total < 1) return wait(over);
    const sort_by = /cheap|lowest price/.test(t)
      ? "price"
      : /quick|fast/.test(t)
        ? "eta"
        : "rating";
    // In a sweet + spicy request the spice tag is one requested flavor, not a ban on sweet alternatives.
    if (mixedCraving.labels.includes("spicy")) delete f.min_spice;
    const filter = { ...f, max_price: cap - cart.total, sort_by };
    if (mixedCraving.desserts) filter.taste = "sweet";
    const rid = selected();
    const results = rid
      ? [await call("get_menu", { ...filter, restaurant_id: rid })]
      : (await call("search_restaurants", filter)).restaurants;
    const { exact, choices } = rankMixedCravings(
      results
        .filter((r) => r.open)
        .flatMap((r) =>
          r.dishes.map((d) => ({
            ...d,
            cuisine: r.cuisine,
            restaurant: r.name,
            quantity: 1,
          })),
        ),
      mixedCraving.labels,
      sort_by,
    );
    s.craving = {
      taste:
        mixedCraving.desserts || mixedCraving.labels.includes("sweet")
          ? "sweet"
          : "any",
      style: "any",
    };
    if (!choices.length)
      return wait(
        "I couldn’t find a match for those flavors within your budget or dietary limits. Nothing was added.",
      );
    s.options = choices;
    emit({ options: choices });
    const intro = exact
      ? "These match both parts of your craving:"
      : choices.length > 1
        ? "I couldn’t find one dish that matches both. Here are separate picks, not a meal combo:"
        : "I couldn’t find one dish that matches both. This option matches one part:";
    return wait(
      intro + "\n" + choices.map(pList).join("\n") + "\nWhich would you like?",
    );
  }
  // Vague cravings only browse. Named dishes and explicit cart edits keep their existing paths.
  const namedDish = keywords(t).some(
    (w) =>
      !["dessert", "healthy", "mango", "chocolate", "plain", "fried"].includes(
        w,
      ),
  );
  const explicitOrder = /\b(?:order|add|buy)\b/.test(t);
  const craving =
    !old && !swap && !remove && !edit && !explicitOrder
      ? inferCraving(t, previousCraving, namedDish)
      : null;
  if (craving) {
    const interpreted = await planCraving(message, craving, emit);
    // Explicitly detected taste and text constraints always take precedence.
    const style =
      craving.style !== "any" ? craving.style : interpreted?.style || "any";
    const taste =
      craving.taste === "any" ? interpreted?.taste || "any" : craving.taste;
    s.craving = { taste, style };
    if (taste === "any" || (interpreted?.clarify && style === "any")) {
      return wait(
        taste === "sweet"
          ? "Do you mean something fruity, creamy, or a traditional mithai? I haven’t added anything."
          : taste === "any"
            ? "Are you in the mood for sweet, spicy, or something mild?"
            : "What matters more right now: something lighter, crunchy, or more filling?",
      );
    }
    const remaining = cap - cart.total;
    if (remaining < 1) return wait(over);
    const sort_by = /cheap|lowest price/.test(t)
      ? "price"
      : /quick|fast/.test(t)
        ? "eta"
        : "rating";
    const filter = { ...f, taste, max_price: remaining, sort_by };
    const rid = selected();
    const results = rid
      ? [await call("get_menu", { ...filter, restaurant_id: rid })]
      : (await call("search_restaurants", filter)).restaurants;
    const { options: choices, styleMatched } = rankCravings(
      results
        .filter((r) => r.open)
        .flatMap((r) =>
          r.dishes.map((d) => ({ ...d, restaurant: r.name, quantity: 1 })),
        ),
      taste,
      style,
      sort_by,
    );
    if (!choices.length)
      return wait(
        "I couldn’t find a matching dish within your dietary or budget limits. What other flavor should I try within the same limits?",
      );
    s.options = choices;
    emit({ options: choices });
    const lines = choices.map((d, i) => pList(d, i)).join("\n");
    const disclaimer = craving.sugary
      ? "\nThe menu doesn’t list sugar amounts, so I can’t verify which is less sweet."
      : "";
    const intro =
      style !== "any" && !styleMatched
        ? "No exact style match, but these fit your other limits:"
        : "Here are some options for that craving:";
    return wait(intro + "\n" + lines + disclaimer + "\nWhich would you like?");
  }
  let browse =
    /\b(show|find|list|browse|options|recommend|suggest|menu|compare)\b/.test(
      t,
    ) && !swap;
  const phrase = swap ? t.split(/ for | with /).at(-1) : t;
  const restaurantName = phrase
    .match(
      /\bfrom ([a-z0-9 &’'\-]+?)(?: under| within| in | with | for |,|$)/,
    )?.[1]
    ?.trim();
  const food = restaurantName
    ? phrase.replace("from " + restaurantName, "")
    : phrase;
  if (
    /\b(?:thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|dozen)\b/.test(
      food,
    )
  )
    return wait("Could you give the quantity and any price limit in digits?");
  const clauses = food.split(/\s+(?:and|plus|aur)\s+/);
  const parts = clauses.filter((part) => keywords(part).length);
  if (
    parts.length &&
    clauses.some(
      (part) =>
        !keywords(part).length &&
        !/^(?:no |without |avoid |under |within |below |in \d|i am |i'm |make it |mild\b|spicy\b|veg\b|jain\b|gluten.free|dairy.free)/.test(
          part,
        ),
    )
  )
    return wait(
      "I couldn’t identify every item. Which dishes should I include together?",
    );
  const requests = (parts.length > 1 && !swap ? parts : [food]).map((part) => ({
    words: keywords(part),
    quantity: old?.quantity ?? quantity(part) ?? 1,
  }));
  if (requests.length > 31)
    return wait(
      "Which dishes should I start with? I can add up to 31 at once.",
    );
  if (requests.some((r) => r.quantity < 1 || r.quantity > 99))
    return "How many servings would you like, from 1 to 99?";
  let words = requests[0].words;
  if (swap && !words.length && old.name.includes("Paneer"))
    words.push("paneer");
  if (
    !words.length &&
    !restaurantName &&
    !swap &&
    !/spicy|surprise|quick|mild|something under|cheapest|fastest|breakfast|lunch|dinner|snack|menu|jain food|vegetarian food|veg food/.test(
      t,
    )
  ) {
    const proposal = await plan(t, emit);
    if (!proposal || proposal.intent === "clarify") return wait(clarification);
    words.push(proposal.query.toLowerCase());
    browse = proposal.intent === "browse" || !explicitOrder;
  }
  const sort_by = /cheap|lowest price/.test(t)
    ? "price"
    : /quick|fast/.test(t)
      ? "eta"
      : "rating";
  const remaining = cap - cart.total + (old ? old.price * old.quantity : 0);
  const find = async ({ words, quantity }, rid) => {
    const filter = {
      ...f,
      sort_by,
      max_price: Math.max(0, Math.floor(remaining / quantity)),
      ...(words.length || restaurantName
        ? {
            query: [...words, restaurantName]
              .filter(Boolean)
              .join(" ")
              .replaceAll("’", "'"),
          }
        : {}),
    };
    const results = rid
      ? [await call("get_menu", { ...filter, restaurant_id: rid })]
      : (await call("search_restaurants", filter)).restaurants;
    const choices = results
      .filter(
        (r) =>
          r.open &&
          (!restaurantName ||
            r.name.toLowerCase().includes(restaurantName.replaceAll("’", "'"))),
      )
      .flatMap((r) =>
        r.dishes
          .filter((d) =>
            words.every(
              (w) =>
                (r.cuisine + " " + d.name).toLowerCase().includes(w) ||
                w === "meghana",
            ),
          )
          .map((d) => ({ ...d, restaurant: r.name, quantity })),
      )
      .filter(
        (d) =>
          d.dish_id !== old?.dish_id &&
          (!old || !/less spicy|milder/.test(t) || d.spice < old.spice) &&
          (!/non[ -]?veg/.test(t) || (!d.veg && !d.egg)),
      );
    const meal = /breakfast/.test(t)
      ? /dosa|idli/i
      : /snack/.test(t)
        ? /samosa|sandwich|burger/i
        : /lunch|dinner/.test(t)
          ? /rice|biryani|paneer/i
          : null;
    return choices.sort(
      (a, b) =>
        (meal ? Number(meal.test(b.name)) - Number(meal.test(a.name)) : 0) ||
        (sort_by === "price"
          ? a.price - b.price
          : sort_by === "eta"
            ? a.eta - b.eta
            : b.rating - a.rating),
    );
  };
  const choices = await find(
    requests[0],
    cartRestaurant || (!restaurantName && s.selectedRestaurant) || undefined,
  );
  if (
    !choices.length &&
    !restaurantName &&
    !swap &&
    requests.length === 1 &&
    words.length
  ) {
    const count = requests[0].quantity;
    if (count > 1)
      return wait(
        `I couldn’t find ${count} servings of ${words.join(" ")} within ₹${remaining}. Which other dish or quantity should I check?`,
      );
    return wait(
      `I couldn’t find ${words.join(" ")} in ${p.city} within your limits. Which other dish should I check?`,
    );
  }
  if (!choices.length)
    return wait(
      restaurantName
        ? "I couldn’t find an available restaurant or safe matching dish with that name. Which other restaurant would you like?"
        : noMatch,
    );
  if (browse) {
    const unique = choices
      .filter((d, i) => choices.findIndex((x) => x.name === d.name) === i)
      .slice(0, 3);
    s.options = unique;
    emit({ options: unique });
    return wait(
      unique
        .map(
          (d, i) =>
            i +
            1 +
            ". " +
            d.name +
            " from " +
            d.restaurant +
            " · ₹" +
            d.price +
            " · " +
            d.eta +
            " min",
        )
        .join("\n") + "\nWhich would you like?",
    );
  }
  if (requests.length === 1) return add([choices[0]], old);
  // Rank only restaurants that can fill the entire basket. Each dish is
  // searched once. The cheapest combination establishes budget feasibility.
  const groups = [choices];
  for (const request of requests.slice(1)) {
    const matches = await find(
      request,
      cartRestaurant || (!restaurantName && s.selectedRestaurant) || undefined,
    );
    if (!matches.length) return wait(noMatch);
    groups.push(matches);
  }
  const fits = (lines) =>
    lines.reduce((sum, d) => sum + d.price * d.quantity, 0) <= remaining;
  let available = false;
  for (const rid of new Set(choices.map((d) => d.restaurant_id))) {
    const menu = groups.map((group) =>
      group.filter((d) => d.restaurant_id === rid),
    );
    if (menu.some((group) => !group.length)) continue;
    available = true;
    const preferred = menu.map(([dish]) => dish);
    if (fits(preferred)) return add(preferred, old);
    const cheapest = menu.map((group) =>
      group.reduce((best, d) => (d.price < best.price ? d : best)),
    );
    if (fits(cheapest)) return add(cheapest, old);
  }
  return wait(
    available
      ? over
      : "Those dishes aren’t available together at one restaurant. Which dish should I start with?",
  );
}
