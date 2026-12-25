const dessert =
  /\b(?:dessert|sweet|gulab jamun|rasgulla|rasmalai|kheer|payasam|mishti doi|kaju katli|barfi|lad[do]+u|halwa|jalebi|ice cream|kulfi|sorbet|custard|brownie|cake|fruit bowl|fruit salad|pudding|chocolate mousse)\b/i;
const fruit = /\b(?:fruit bowl|fruit salad|fresh fruit|sorbet)\b/i;
const creamy =
  /\b(?:ice cream|kulfi|custard|mousse|rasmalai|pudding|kheer|payasam|yogurt|lassi)\b/i;
const traditional =
  /\b(?:gulab jamun|rasgulla|rasmalai|kheer|payasam|mishti doi|kaju katli|barfi|lad[do]+u|halwa|jalebi|kulfi)\b/i;
const chocolate = /\b(?:chocolate|cocoa|brownie)\b/i;
const bite = /\b(?:salad|idli|sushi|soup|sandwich|pav|samosa|momos|dosa)\b/i;
const crunch = /\b(?:crispy|crunchy|fried|fries|chips|toast|samosa|bhel)\b/i;
export function fitsTaste(dish, cuisine, taste) {
  if (!taste) return true;
  const isSweet =
    dessert.test(dish.name) || /^desserts?$/i.test(cuisine.trim());
  if (taste === "sweet") return isSweet;
  if (taste === "spicy") return !isSweet && dish.spice >= 3;
  if (taste === "mild") return !isSweet && dish.spice <= 1;
  return !isSweet;
}

const broad =
  /\b(?:something|anything|crav(?:e|ing)|feel like|in the mood|recommend|suggest|kuch)\b/;
const sweetHint = /\b(?:sweet|desserts?|mithai|meeth[aei]|mith[aei])\b/;
const kind = {
  fruity: /\b(?:fruity|fruit(?:-based)?|fresh|refreshing)\b/,
  creamy: /\b(?:creamy|creamier|ice cream|custard)\b/,
  traditional: /\b(?:traditional|indian sweet|mithai|desi)\b/,
  chocolate: /\b(?:chocolate|cocoa|chocolatey)\b/,
  light: /\b(?:light|lighter|not heavy|not too sweet|less sweet|less sugary)\b/,
  crunchy: /\b(?:crunchy|crispy)\b/,
};
// Conjunctions carry multiple requirements. They are never a cart command.
export function inferMixedCraving(t) {
  if (
    /\b(?:add|order|buy|remove|replace|swap|checkout|quantity|cart)\b/.test(t)
  )
    return null;
  if (/\bmeit\b/.test(t) && sweetHint.test(t))
    return {
      clarify: "Did you mean meat and sweet, or something mild and sweet?",
    };
  if (!/\b(?:and|with|plus|aur)\b|[&+]/.test(t)) return null;
  const sweet = sweetHint.test(t) && !/\b(?:not|nothing|no) sweet\b/.test(t);
  const spicy =
    /\b(?:spicy|spice|hot)\b/.test(t) &&
    !/\b(?:no|not|less|non[ -]?|without)[ -]?(?:spicy|spice|hot)\b/.test(t);
  const meat = /\bmeat\b/.test(t) && !/\b(?:no|without|avoid) meat\b/.test(t);
  if (sweet && spicy) return { labels: ["sweet", "spicy"] };
  if (sweet && meat) return { labels: ["sweet", "meat"] };
  const styles = Object.keys(kind).filter(
    (key) =>
      ["fruity", "creamy", "traditional", "chocolate", "crunchy"].includes(
        key,
      ) &&
      kind[key].test(t) &&
      !new RegExp("\\b(?:not|no|without|avoid) " + key + "\\b").test(t),
  );
  if (styles.length > 1)
    return { labels: styles, desserts: sweet || styles.includes("fruity") };
  return null;
}

const fruitFlavor =
  /\b(?:mango|strawberry|raspberry|blueberry|banana|pineapple|peach|fruit)\b/i;
const sweetGlaze =
  /\b(?:sweet[ -](?:and[ -])?(?:spicy|hot|chill?i)|honey[ -](?:chill?i|glazed)|sweet[ -]glazed)\b/i;
const meatDish = /\b(?:chicken|mutton|lamb|pork|beef|turkey|duck)\b/i;
const labelPatterns = { creamy, traditional, chocolate, crunchy: crunch };

export function rankMixedCravings(rows, labels, sort) {
  const match = (dish, label) => {
    if (label === "sweet")
      return (
        fitsTaste(dish, dish.cuisine, "sweet") || sweetGlaze.test(dish.name)
      );
    if (label === "spicy") return dish.spice >= 3;
    if (label === "meat")
      return !dish.veg && !dish.egg && meatDish.test(dish.name);
    if (label === "fruity")
      return fruit.test(dish.name) || fruitFlavor.test(dish.name);
    return labelPatterns[label]?.test(dish.name) ?? false;
  };
  const reasons = {
    sweet: "sweet",
    spicy: "spicy",
    meat: "meat dish",
    fruity: "fruit flavor",
    creamy: "creamy",
    traditional: "traditional sweet",
    chocolate: "chocolate",
    crunchy: "crispy-style",
  };
  const ranked = rows
    .map((dish) => ({
      ...dish,
      matches: labels.filter((label) => match(dish, label)),
    }))
    .filter((dish) => dish.matches.length)
    .sort(
      (a, b) =>
        b.matches.length - a.matches.length ||
        (sort === "price"
          ? a.price - b.price
          : sort === "eta"
            ? a.eta - b.eta
            : b.rating - a.rating || a.eta - b.eta || a.price - b.price),
    );
  const exact = ranked.filter((dish) => dish.matches.length === labels.length);
  const choices = exact.length
    ? exact
    : labels
        .map((label) => ranked.find((dish) => dish.matches.includes(label)))
        .filter(Boolean);
  const seen = new Set();
  return {
    exact: exact.length > 0,
    choices: choices
      .filter((dish) => {
        const key = dish.name
          .toLowerCase()
          .replace(/^(?:mini|small|large|family|regular|special)\s+/, "");
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, 3)
      .map(({ matches, ...dish }) => ({
        ...dish,
        reason: matches.map((x) => reasons[x]).join(" + "),
      })),
  };
}

export function inferCraving(t, previous, hasNamedDish) {
  if (hasNamedDish) return null;
  // An explicit texture outranks a generic lightness hint.
  const style = [
    "crunchy",
    "creamy",
    "fruity",
    "traditional",
    "chocolate",
    "light",
  ].find(
    (key) =>
      kind[key].test(t) &&
      !new RegExp("\\b(?:not|no|without) " + key + "\\b").test(t),
  );
  let taste =
    sweetHint.test(t) && !/\b(?:not|nothing) sweet\b/.test(t) ? "sweet" : null;
  if (!taste && (broad.test(t) || t === "savory" || t === "savoury"))
    taste = /\b(?:savou?ry|salty|namkeen)\b/.test(t)
      ? "savory"
      : /\b(?:not spicy|less spicy|no spice|non.spicy|mild)\b/.test(t)
        ? "mild"
        : /\bspicy\b/.test(t)
          ? "spicy"
          : /\b(?:light|lighter|crispy|crunchy)\b/.test(t)
            ? "mild"
            : /\b(?:fruity|refreshing|creamy)\b/.test(t)
              ? "sweet"
              : null;
  const isRefinement =
    /^(?:(?:can you )?make (?:it|that) (?:more |less )?|can you show me |something (?:more )?|show me |i want |maybe |more |a bit |a little |a |less )?(?:fruity|fruit.?based|creamy|traditional|chocolatey|light(?:er)?|crunchy|crispy|not too sweet|sweet|savou?ry|milder|spicier|cheaper)(?:\b|$)/.test(
      t,
    ) || /^(?:(?:under|within|below)\s*₹?\s*\d+|\d+\s*min)/.test(t);
  if (!taste && previous && /^(?:spicy|mild)(?: please)?$/.test(t))
    taste = t.startsWith("spicy") ? "spicy" : "mild";
  if (!taste && previous && isRefinement) taste = previous.taste;
  if (
    !taste &&
    broad.test(t) &&
    /\b(?:comfort(?:ing)?|indulgent|cozy|cosy|filling|refreshing|fresh|something nice|surprise me)\b/.test(
      t,
    )
  )
    taste = "any";
  if (!taste) return null;
  return {
    taste,
    style:
      style ||
      (previous?.taste === taste && isRefinement ? previous.style : "any"),
    refine: Boolean(previous && isRefinement),
    sugary:
      /\b(?:not too sweet|less (?:sweet|sugary)|low[ -]sugar|low[ -]sweet)\b/.test(
        t,
      ),
  };
}
export function rankCravings(rows, taste, style, sort) {
  function signals(d) {
    const labels = [];
    if (fruit.test(d.name)) labels.push("fruity");
    if (creamy.test(d.name)) labels.push("creamy");
    if (traditional.test(d.name)) labels.push("traditional");
    if (chocolate.test(d.name)) labels.push("chocolate");
    if (crunch.test(d.name)) labels.push("crunchy");
    if (taste === "sweet" ? fruit.test(d.name) : bite.test(d.name))
      labels.push("light");
    return labels;
  }
  const notes = {
    fruity: "fruit-based option",
    creamy: "creamy dessert style",
    traditional: "traditional sweet",
    chocolate: "chocolate option",
    crunchy: "crispy-style option",
    light: taste === "sweet" ? "fruit-based option" : "lighter-style pick",
  };
  const seen = new Set();
  const ranked = rows
    .map((dish) => {
      const labels = signals(dish);
      const matched = style !== "any" && labels.includes(style);
      return {
        ...dish,
        match: matched,
        reason:
          notes[matched ? style : labels[0]] ||
          (taste === "sweet"
            ? "sweet menu pick"
            : taste === "mild"
              ? "low spice level"
              : taste === "spicy"
                ? "higher spice level"
                : "savory menu pick"),
      };
    })
    .sort(
      (a, b) =>
        Number(b.match) - Number(a.match) ||
        (sort === "price"
          ? a.price - b.price
          : sort === "eta"
            ? a.eta - b.eta
            : b.rating - a.rating || a.eta - b.eta || a.price - b.price),
    );
  const options = ranked
    .filter((d) => {
      const key = d.name
        .toLowerCase()
        .replace(/^(?:mini|small|large|family|regular|special)\s+/, "");
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 3);
  return { options, styleMatched: options.some((o) => o.match) };
}
