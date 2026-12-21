import { spawn } from "node:child_process";

export async function harness(port, env = {}) {
  const server = spawn(process.execPath, ["server.js"], {
    env: { ...process.env, PORT: port, DB: ":memory:", FAST: "1", ...env },
    stdio: ["ignore", "pipe", "inherit"],
  });
  process.on("exit", () => server.kill());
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
  return { base, post, token, stop: () => server.kill() };
}
