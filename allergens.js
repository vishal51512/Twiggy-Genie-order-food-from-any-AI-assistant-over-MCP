// Deliberately conservative within each named family. Preserve exact matches for new tags.
const groups = [
  [
    "milk",
    "dairy",
    "lactose",
    "casein",
    "whey",
    "paneer",
    "cheese",
    "butter",
    "ghee",
  ],
  ["peanut", "peanuts", "groundnut", "groundnuts", "moongphali"],
  [
    "treenut",
    "treenuts",
    "cashew",
    "cashews",
    "kaju",
    "almond",
    "almonds",
    "pistachio",
    "walnut",
    "walnuts",
    "hazelnut",
    "pecan",
  ],
  ["wheat", "gluten", "barley", "rye"],
  ["shellfish", "prawn", "prawns", "shrimp", "crab", "lobster", "crustaceans"],
  ["fish", "finfish"],
  ["soy", "soya", "soybean", "soybeans"],
  ["egg", "eggs"],
  ["sesame", "sesameseeds", "til"],
];
function family(value) {
  const key = value.toLowerCase().replace(/[\s_-]/g, "");
  if (key === "nuts" || key === "nut") return ["peanut", "treenut"];
  if (key === "seafood") return ["fish", "shellfish"];
  return [groups.find((g) => g.includes(key))?.[0] ?? key];
}
export function conflict(declared, excluded) {
  const blocked = new Set(
    excluded.flatMap((x) => [
      ...family(x),
      ...x.split(/[,;/ ]/).flatMap(family),
    ]),
  );
  return declared.some((x) => family(x).some((k) => blocked.has(k)));
}
export function safe(d, diet, allergens) {
  return (
    (diet === "nonveg" ||
      (d.veg && (diet !== "jain" || d.jain)) ||
      (diet === "eggetarian" && d.egg)) &&
    !conflict(d.allergens, allergens)
  );
}
