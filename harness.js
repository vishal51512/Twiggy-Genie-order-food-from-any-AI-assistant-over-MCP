import { spawn } from "node:child_process";

export async function harness(port, env = {}) {
  // Never send tests to the configured database or provider accidentally.
  const isolated = { ...process.env };
  for (const name of [
    "DATABASE_URL",
    "TWIGGY_CATALOGUE_DB",
    "POSTGRES_URL",
    "SUPABASE_CA_CERT",
    "VERCEL",
    "RENDER",
    "GENIE_API_KEY",
    "GROQ_API_KEY",
    "GOOGLE_CLIENT_ID",
    "GOOGLE_CLIENT_SECRET",
    "TWIGGY_PUBLIC_ORIGIN",
    "RENDER_EXTERNAL_URL",
  ])
    delete isolated[name];
  const server = spawn(process.execPath, ["server.js"], {
    env: { ...isolated, ...env, PORT: port, DB: ":memory:", FAST: "1" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const stop = () => server.kill();
  process.once("exit", stop);
  server.once("exit", () => process.off("exit", stop));
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.once("exit", (code) =>
      reject(Error("Harness service exited before listening (" + code + ")")),
    );
    server.stdout.once("data", resolve);
  });
  const base = "http://127.0.0.1:" + port;
  async function post(path, data, token) {
    const response = await fetch(base + "/api/" + path, {
      method: "POST",
      headers: {
        authorization: "Bearer " + token,
        "content-type": "application/json",
      },
      body: JSON.stringify(data),
    });
    if (!response.ok) throw Error(await response.text());
    if (path === "chat")
      return (await response.text())
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
    return response.json();
  }
  const token = async (p = {}) =>
    (await post("eval/token", { city: "Bengaluru", diet: "veg", ...p })).token;
  return { base, post, token, stop };
}
