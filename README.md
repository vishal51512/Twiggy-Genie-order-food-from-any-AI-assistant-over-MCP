# Twiggy Genie

A food-ordering simulator with an authenticated Streamable HTTP MCP server, a web chat client and a SQLite commerce service. No payments, live delivery or model key required.

**Data status** · The challenge files were unavailable in the checkout. [catalogue.js](catalogue.js) generates **synthetic** menus for 120 restaurants in six cities with 3,000 dish variants. The 40 scenarios in [eval.js](eval.js) are locally authored. Official catalogue import and evaluation against the organizer's intents remain outstanding. Never rely on these fixtures for real dietary advice.

## Run locally

Use Node.js 24 and npm.

```sh
npm ci
npm start
```

Open [Genie](http://localhost:3000). The first visit creates a vegetarian guest account in Bengaluru with a ₹500 limit. Use the profile icon for signup and login. Editing the profile clears the cart and any pending confirmation.

1. Try “Order paneer tikka” and then “Swap the paneer for something less spicy”.
2. Check the preview and say “yes”. Watch status updates in chat or open Orders.
3. Try “my usual” with an empty cart to repeat the latest uncancelled order if it is also the most recent order.

Voice input uses browser speech recognition when available. Review the transcript before sending. Toggle spoken responses with the speaker icon. Speech processing may involve your browser's provider. Limited Hinglish examples include “ek teekha biryani” and “haan”.

## Connect an MCP client

Create a fresh isolated user with a 24-hour bearer token. Replace the base URL with your HTTPS deployment for remote use.

```sh
BASE=http://localhost:3000
curl -sS "$BASE/api/eval/token" -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanuts"],"city":"Bengaluru","budget":500}'
```

The response is `{"token":"..."}`. The other diet values are `jain`, `eggetarian` and `nonveg`. Cities include Bengaluru, Mumbai, Delhi, Hyderabad, Pune and Chennai. An optional address defaults to City centre.

In MCP Inspector select **Streamable HTTP**, URL `http://localhost:3000/mcp`, and supply the header `Authorization: Bearer <token>`. Connect and list tools. The official SDK client in [client.js](client.js) is exercised by both Genie and the tests.

| Tool | Example arguments |
| --- | --- |
| search_restaurants | `{"veg":true,"max_price":299,"max_eta":30,"min_spice":3}` |
| get_menu | `{"restaurant_id":"r1"}` |
| add_to_cart | `{"dish_id":"r1d1","quantity":1}` |
| view_cart | `{}` |
| preview_order | `{}` |
| place_order | `{"confirmation_id":"<from preview_order>"}` |
| track_order | `{"order_id":"<from place_order>"}` |
| cancel_order | `{"order_id":"<from place_order>"}` |

Show the preview to the buyer and wait for explicit consent before calling place_order. Above ₹2,000, the first call requests another approval. Ask again, then repeat with the same id and `second_confirmation: true`. If a confirmation expires or the cart changes, preview again.

Search returns up to five matching dishes per open restaurant. Use get_menu for the complete safe selection. Optional filters include query, cuisine, diet, exclude_allergens, min_rating and max_spice. Prices are rupees, ETA is in minutes and spice is 0–3. Cart updates support `mode: "set"`, quantity zero for removal and `replace_id` for atomic swaps. One restaurant per cart.

## HTTP endpoints

- POST /api/signup accepts email, password (8–100 characters) and the profile fields above. POST /api/login takes email and password. Both return a token.
- Send the bearer token for GET or PUT /api/profile, POST /api/logout, GET /api/orders and GET /api/events (SSE).
- POST /api/tools/{name} accepts the same JSON as each MCP tool. POST /api/chat accepts `{"message":"two pizzas"}` and streams newline-delimited JSON.

## Verification

```sh
npm test
npm run eval
# With npm start running and Chromium installed
CHROMIUM=/usr/bin/chromium npm run smoke
```

Seven tests cover real client negotiation and schemas, auth, isolation, diet, allergies, closed restaurants, stale and replayed confirmations, price limits, double approval, cancellation and the simulator. The Chromium smoke test captures two viewport sizes and completes mobile checkout.

| Local synthetic run | Result |
| --- | ---: |
| Tasks passed | 40/40 |
| Tasks with detected constraint violations | 0 |
| Mean MCP calls per task | 3.425 |
| Mean latency per task | 16 ms |
| Model API cost | $0 |

The harness starts an isolated in-memory service, creates one account per case and sends all turns through chat and HTTP MCP. Timing excludes setup, account creation, final verification and the cosmetic streaming delay. It includes all turns in a task. Cost excludes compute and hosting. The checks cover the assertions encoded for each case, not every possible natural-language interpretation.

The first run passed 37/40. “Coffee” matched Filter Coffee House and selected a dosa. Genie now checks the requested food against the dish and cuisine after restaurant search. Preserving “peanut” in positive requests and normalizing “biriyani” fixed the other two failures.

## Deployment

Use a single Node 24 service, TLS termination, a writable persistent volume and unbuffered streaming responses. PORT defaults to 3000 and DB defaults to twiggy.db. The included Render Blueprint requests a paid service with persistent storage. Review costs before provisioning.

```sh
docker build -t twiggy-genie .
docker run --rm -p 3000:3000 -v twiggy-data:/data twiggy-genie
```

The simulator is intended for demos. Before exposing it at scale add abuse controls for guest creation, request throttling, token rotation, database backups and monitoring. See [ARCHITECTURE.md](ARCHITECTURE.md) for the trust boundaries and limitations.
