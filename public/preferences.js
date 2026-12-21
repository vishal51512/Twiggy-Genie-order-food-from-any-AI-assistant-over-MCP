const byId = (id) => document.getElementById(id);
const form = byId("preferences-form");
const save = byId("preferences-save");
const error = byId("preferences-error");
let ready = false;
async function responseJson(target, options) {
  const response = await fetch(target, options);
  if (response.status === 401) {
    location.replace("/login");
    throw Error("Please sign in again.");
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok)
    throw Error(
      data.error || "Couldn’t complete the request. Please try again.",
    );
  return data;
}
const jsonOptions = (method, body) => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});
async function loadPreferences() {
  try {
    const [config, profile] = await Promise.all([
      responseJson("/api/config"),
      responseJson("/api/profile"),
    ]);
    if (!config.cities?.length)
      throw Error("The city list isn’t available yet. Refresh to try again.");
    const city = byId("city");
    city.replaceChildren(...config.cities.map((c) => new Option(c, c)));
    city.value = config.cities.includes(profile.city)
      ? profile.city
      : config.cities[0];
    byId("diet").value = profile.diet;
    byId("budget").value = String(profile.budget);
    byId("address").value =
      profile.address === "City centre" ? "" : profile.address || "";
    byId("allergens").value = (profile.allergens || []).join(", ");
    ready = true;
    save.disabled = false;
  } catch (e) {
    error.textContent = e.message;
  }
}
form.onsubmit = async (event) => {
  event.preventDefault();
  if (!ready || save.disabled) return;
  const values = Object.fromEntries(new FormData(form));
  error.textContent = "";
  save.disabled = true;
  try {
    await responseJson(
      "/api/profile",
      jsonOptions("PUT", {
        city: values.city,
        diet: values.diet,
        budget: Number(values.budget),
        address: values.address.trim() || "City centre",
        allergens: values.allergens
          .split(",")
          .map((value) => value.trim())
          .filter(Boolean),
      }),
    );
    location.replace("/app");
  } catch (e) {
    error.textContent = e.message;
    save.disabled = false;
  }
};
byId("preferences-logout").onclick = async () => {
  try {
    await responseJson("/api/logout", jsonOptions("POST", {}));
    location.replace("/login");
  } catch (e) {
    error.textContent = e.message;
  }
};
loadPreferences();
