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
function families(value) {
  const normalized = value.toLowerCase().replace(/tree[ _-]+nuts?/g, "treenut");
  return [
    ...family(normalized),
    ...normalized
      .split(/[\s,;/()_-]+/)
      .filter(Boolean)
      .flatMap(family),
  ];
}
export function conflict(declared, excluded) {
  if (!declared.length || !excluded.length) return false;
  const blocked = new Set(excluded.flatMap(families));
  return declared.some((x) => families(x).some((k) => blocked.has(k)));
}
// Unknown exclusions cannot be verified from the catalogue. Fail closed.
export function supportedAllergen(value) {
  const key = String(value)
    .toLowerCase()
    .replace(/[\s_-]/g, "");
  return (
    ["nuts", "nut", "seafood"].includes(key) ||
    groups.some((g) => g.includes(key))
  );
}
export function safe(d, diet, allergens) {
  return (
    allergens.every(supportedAllergen) &&
    (diet === "nonveg" ||
      (d.veg && (diet !== "jain" || d.jain)) ||
      (diet === "eggetarian" && d.egg)) &&
    !conflict(d.allergens, allergens)
  );
}
