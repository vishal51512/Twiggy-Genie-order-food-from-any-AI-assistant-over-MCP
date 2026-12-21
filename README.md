# Twiggy Genie

[Open the live demo](https://twiggy-genie-vs.onrender.com) · [Architecture](ARCHITECTURE.md) · [Data import](docs/DATA.md)

**Remote MCP endpoint** `https://twiggy-genie-vs.onrender.com/mcp` · Streamable HTTP with bearer authentication.

The free Render service may take a minute to wake and can lose its SQLite database after a restart or deployment. Use test identities and fictitious addresses only.

![Genie chat and cart](docs/genie.png)

A food-ordering simulator with an authenticated Streamable HTTP MCP server, a web chat client and a SQLite commerce service. No payments, live delivery or model key required.

**Data status** · The challenge files were unavailable in the checkout. [fixtures.js](fixtures.js) generates **synthetic** menus for 120 restaurants in six cities with 3,000 dish variants. The 40 scenarios in [scenarios.js](scenarios.js) are locally authored. Official catalogue import and evaluation against the organizer's intents remain outstanding. Never rely on these fixtures for real dietary advice.

## Run locally

Use Node.js 24 and npm.

```sh
npm ci
npm start
```

Open [Genie](http://localhost:3000). New visitors land on the separate login page, with links to sign up or explicitly continue as a guest. After login, the browser uses an HttpOnly session cookie; logging out revokes it. Editing the profile clears the cart and any pending confirmation.

1. Try “Order paneer tikka” and then “Swap the paneer for something less spicy”.
2. Check the preview and say “yes”. Watch status updates in chat or open Orders.
3. Try “my usual” with an empty cart to repeat the latest uncancelled order.
4. Try “Show me pizza under ₹250” and then “the second one”. Asking to browse leaves the cart unchanged. Meal suggestions change with the time in India.
5. Select **Start group order** in a populated cart. Create a link and open it in a separate browser session. A guest can add dishes for 30 minutes. The host can stop sharing at any time. Each addition invalidates the previous confirmation.

Voice input uses browser speech recognition when available. Review the transcript before sending. Toggle spoken responses with the speaker icon. Speech processing may involve your browser's provider. Limited Hinglish examples include “ek teekha biryani”, “do teekhe biryani 500 rupaye ke andar, peanuts nahi” and “haan”.

## Google sign-in (optional)

Create a **Web application** OAuth client in [Google Auth Platform](https://console.cloud.google.com/auth/clients). Add the exact authorized redirect URI
`https://twiggy-genie-vs.onrender.com/auth/google/callback`; for local testing add
`http://localhost:3000/auth/google/callback`. Configure the consent screen and, if the consent app is in Testing, add the accounts that will be allowed to sign in.

Set `TWIGGY_PUBLIC_ORIGIN` to the matching origin (no path), and set
`GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in the server environment. Keep the
secret out of Git and browser code. Render's `RENDER_EXTERNAL_URL` is used if
the public origin is not set. The Google button stays hidden until configured.
The server verifies Google ID tokens and keeps the browser session in its own
database. A Google login will not silently take over an existing password account
with the same email. The published test-token endpoint and bearer-authenticated
MCP contract never require a Google login.

## Connect an MCP client

Create a fresh isolated user with a 24-hour bearer token. Use the deployed base URL below or substitute `http://localhost:3000` for local development.

```sh
BASE=https://twiggy-genie-vs.onrender.com
curl -sS "$BASE/api/eval/token" -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanuts"],"city":"Bengaluru","budget":500}'
```

The response is `{"token":"..."}`. The other diet values are `jain`, `eggetarian` and `nonveg`. Cities include Bengaluru, Mumbai, Delhi, Hyderabad, Pune and Chennai. An optional address defaults to City centre.

In MCP Inspector select **Streamable HTTP**, URL `https://twiggy-genie-vs.onrender.com/mcp`, and supply the header `Authorization: Bearer <token>`. Connect and list tools. MCP Inspector CLI 2.20.0 was tested locally with tools/list and view_cart. The official SDK client in [client.js](client.js) is exercised by both Genie and the tests.

| Tool               | Example arguments                                         |
| ------------------ | --------------------------------------------------------- |
| search_restaurants | `{"veg":true,"max_price":299,"max_eta":30,"min_spice":3}` |
| get_menu           | `{"restaurant_id":"r1"}`                                  |
| add_to_cart        | `{"dish_id":"r1d1","quantity":1}`                         |
| view_cart          | `{}`                                                      |
| preview_order      | `{}`                                                      |
| place_order        | `{"confirmation_id":"<from preview_order>"}`              |
| track_order        | `{"order_id":"<from place_order>"}`                       |
| cancel_order       | `{"order_id":"<from place_order>"}`                       |

Show the preview to the buyer and wait for explicit consent before calling place_order. Above ₹2,000, the first call requests another approval. Ask again, then repeat with the same id and `second_confirmation: true`. If a confirmation expires or the cart changes, preview again.

Search returns up to five matching dishes per open restaurant. Use get_menu for the complete safe selection. Optional filters include query, cuisine, diet, exclude_allergens, min_rating and max_spice. Prices are rupees, ETA is in minutes and spice is 0–3. Cart updates support `mode: "set"`, quantity zero for removal and `replace_id` for atomic swaps. Use `additional` for atomic additions such as `{"dish_id":"r5d1","additional":[{"dish_id":"r5d5","quantity":1}]}`. One restaurant per cart.

## Optional model

Genie runs without credentials using a rule-based agent. To enable model-assisted lookup for unfamiliar requests, set `GENIE_API_KEY` in the server environment. Optional settings are `GENIE_MODEL` (default `gpt-4.1-mini`) and `GENIE_URL` (default OpenAI Chat Completions). Enabling this sends the current unrecognized message to the configured provider. The provider can only propose a food search. The executor retains control over checkout. The free demo uses the local parser. Provider integration tests use a mock.

For priced model runs supply `INPUT_USD_PER_MILLION` and `OUTPUT_USD_PER_MILLION`. Missing token counts or rates for reported model calls produce a null cost. Never commit a provider key.

## HTTP endpoints

- POST /api/signup accepts email, password (8–100 characters) and the profile fields above. POST /api/login takes email and password. Both return a token.
- Send the bearer token for GET or PUT /api/profile, POST /api/logout, GET /api/orders and GET /api/events (SSE).
- POST /api/tools/{name} accepts the same JSON as each MCP tool. POST /api/chat accepts `{"message":"two pizzas"}` and streams newline-delimited JSON.

## Verification

```sh
npm test
npm run eval
# With npm start running, check all eight MCP tools against local fixtures
npm run verify
# Repeat against the public simulator with fresh guest accounts
npm run verify -- https://twiggy-genie-vs.onrender.com
# With npm start running and Chromium installed
CHROMIUM=/usr/bin/chromium npm run smoke
```

Seventeen tests cover real client negotiation and schemas, auth, isolation, diet, allergies, closed restaurants, stale and replayed confirmations, price limits, double approval, cancellation and the simulator. The Chromium smoke test captures two viewport sizes and checks mobile checkout, live status and a second browser adding to a group cart.

| Docker build, synthetic suite             | Result |
| ----------------------------------------- | -----: |
| Tasks passed                              |  40/40 |
| Tasks with detected constraint violations |      0 |
| Mean MCP calls per task                   |  3.425 |
| Mean latency per task                     |  16 ms |
| Model API cost                            |     $0 |

The Docker build runs the tests and synthetic evaluations in an isolated stage. A failed case stops the build. The harness starts an isolated in-memory service, creates one account per case and sends all turns through chat and HTTP MCP. Timing excludes setup, account creation, final verification and the cosmetic streaming delay. It includes all turns in a task. Cost excludes compute and hosting. The checks cover the assertions encoded for each case, not every possible natural-language interpretation.

The first run passed 37/40. “Coffee” matched Filter Coffee House and selected a dosa. Genie now checks the requested food against the dish and cuisine after restaurant search. Preserving “peanut” in positive requests and normalizing “biriyani” fixed the other two failures.

## Deployment

Use a single Node 24 service, TLS termination, a writable persistent volume and unbuffered streaming responses. PORT defaults to 3000 and DB defaults to twiggy.db. The included Render Blueprint specifies a free demo with ephemeral storage. Use the Docker volume below for local persistence.

```sh
docker build -t twiggy-genie .
docker run --rm -p 3000:3000 -v twiggy-data:/data twiggy-genie
```

The simulator is intended for demos. Login and guest provisioning have IP rate limits. Before production use add broader abuse protection, token rotation, backups and monitoring. See [ARCHITECTURE.md](ARCHITECTURE.md) for the trust boundaries and limitations.
