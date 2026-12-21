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
  light:
    /\b(?:light|lighter|mild|not heavy|not too sweet|less sweet|less sugary)\b/,
  crunchy: /\b(?:crunchy|crispy)\b/,
};
export function inferCraving(t, previous, hasNamedDish) {
  if (hasNamedDish) return null;
  const style = Object.keys(kind).find((key) => kind[key].test(t));
  let taste =
    sweetHint.test(t) && !/\b(?:not|nothing) sweet\b/.test(t) ? "sweet" : null;
  if (!taste && (broad.test(t) || t === "savory" || t === "savoury"))
    taste = /\b(?:savou?ry|salty|namkeen)\b/.test(t)
      ? "savory"
      : /\bspicy\b/.test(t)
        ? "spicy"
        : /\b(?:mild|not spicy|light|lighter|crispy|crunchy)\b/.test(t)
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
