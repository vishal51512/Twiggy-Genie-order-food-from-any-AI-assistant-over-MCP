// A catalogue of dietary flags and allergen tags is not a full ingredient list.
const ingredients =
  "(?:onions?|garlic|coriander|cilantro|mushrooms?|tomatoes?|tomato|capsicum|bell peppers?|ginger|cumin|cardamom|raisins?|coconut|olives?|pickles?|mayonnaise|cheese|butter|ghee|milk|dairy|eggs?|peanuts?|groundnuts?|tree[ -]?nuts?|nuts?|gluten|wheat|fish|shellfish|seafood|soy(?:a)?|sesame|meat|chicken)";
const list =
  ingredients +
  "(?:(?:\\s*,\\s*|\\s+and\\s+|\\s+or\\s+|\\s*&\\s*)" +
  ingredients +
  ")*";
const soft = () =>
  new RegExp(
    "\\b(?:i (?:really )?)?(?:hate|dislike|don'?t like|not a fan of|prefer to avoid)\\s+(" +
      list +
      ")\\b",
    "gi",
  );
const hard = () =>
  new RegExp(
    "\\b(?:no|without|avoid|allergic to|allergy to|can'?t have|cannot have|must not contain|free of)\\s+(" +
      list +
      ")\\b",
    "gi",
  );
const named = () => new RegExp("\\b" + ingredients + "\\b", "gi");
const canonical = (value) =>
  value
    .toLowerCase()
    .replace(
      /^(onion|mushroom|pepper|raisin|olive|pickle|egg|peanut|groundnut)s$/,
      "$1",
    )
    .replace(/^tomatoes$/, "tomato")
    .replace(/^cilantro$/, "coriander");
const matches = (text, pattern) =>
  [...text.matchAll(pattern)].flatMap((m) =>
    [...m[1].matchAll(named())].map((x) => canonical(x[0])),
  );
export function parsePreferences(text) {
  const dislikes = matches(text, soft());
  const cleaned = text.replace(soft(), " ");
  const strict = matches(cleaned, hard());
  // Explicit declarations can include foods outside our known vocabulary.
  // Preserve those exclusions so the commerce layer can fail closed.
  const allergyPhrase = cleaned.match(
    /\b(?:allergic to|allerg(?:y|ies) to)\s+([^.!?;]+)/i,
  )?.[1];
  if (allergyPhrase) {
    const phrase = allergyPhrase.split(
      /\b(?:but|under|within|please|show|find|recommend|i (?:want|need|prefer))\b/i,
    )[0];
    for (const raw of phrase.split(/\s*,\s*|\s+and\s+|\s+or\s+|\s*&\s*/i)) {
      const value = raw
        .trim()
        .replace(/\s+(?:please|too|also)$/i, "")
        .trim();
      if (/^[a-z][a-z\s-]{0,59}$/i.test(value)) strict.push(canonical(value));
    }
  }
  const suffix = cleaned.match(
    /\b(tree[ -]?nuts?|[a-z-]+)\s+allerg(?:y|ies)\b/i,
  )?.[1];
  if (
    suffix &&
    !["an", "a", "food", "severe", "any", "my", "your", "no"].includes(
      suffix.toLowerCase(),
    )
  )
    strict.push(canonical(suffix));
  const unspecified =
    /\b(?:i (?:have|suffer from)|my) (?:an? |food |severe )*allerg(?:y|ies)\b/i.test(
      cleaned,
    ) && !strict.length;
  if (unspecified) strict.push("unspecified allergy verification required");
  const oil =
    /\b(?:less oily|not (?:too )?oily|low[ -]oil|oil[ -]free|no oil|not greasy|less greasy)\b/i.test(
      text,
    );
  const nutrition =
    /\b(?:low[ -]calorie|low calories|low[ -]fat|high[ -]protein|calorie count|calories|nutrition|nutritious)\b/i.test(
      text,
    );
  const guarantee =
    /\b(?:severe|life[ -]threatening|anaphyla\w*|cross[ -](?:contact|contamination)|guarantee(?:d|s)?)\b/i.test(
      text,
    ) &&
    /\b(?:allerg\w*|cross[ -](?:contact|contamination)|(?:nut|peanut|gluten|dairy)[ -]free)\b/i.test(
      text,
    );
  return {
    dislikes: [...new Set(dislikes)],
    strict: [...new Set(strict)],
    oil,
    nutrition,
    guarantee,
    cleaned,
  };
}
export function stripExcludedPhrases(text) {
  return text
    .replace(soft(), " ")
    .replace(hard(), " ")
    .replace(
      /\b(?:peanuts?|milk|dairy|eggs?|gluten|nuts?)\s+allerg(?:y|ies)\b/gi,
      " ",
    )
    .replace(/\b(?:peanuts?|milk|dairy|eggs?|gluten|nuts?)[ -]free\b/gi, " ");
}
export function matchesDislike(name, dislikes) {
  const text = name
    .toLowerCase()
    .replace(/\bcilantro\b/g, "coriander")
    .replace(/\btomatoes\b/g, "tomato");
  // All dislike values come from the bounded vocabulary above.
  return dislikes.some((x) => new RegExp("\\b" + x + "s?\\b", "i").test(text));
}
export const CROSS_CONTACT = "cross-contact verification required";
