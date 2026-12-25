# Twiggy Genie

[Open the live demo](https://twiggy-genie-pink.vercel.app) · [Architecture](ARCHITECTURE.md) · [Data import](docs/DATA.md) · [Judge demo and verification](docs/JUDGE.md)

**Remote MCP endpoint** `https://twiggy-genie-pink.vercel.app/mcp` · Streamable HTTP with bearer authentication.

The Vercel demo persists sessions and orders in Supabase. Vercel is the canonical judge/demo deployment; the older Render demo may differ and is not the submission URL. Use test identities and fictitious addresses only.

![Genie chat and cart](docs/genie.png)

A food-ordering simulator with an authenticated Streamable HTTP MCP server, a web chat client and a PostgreSQL-backed commerce service. No payments, live delivery or model key required.

**Data status** · The organizer's v1 ZIP was supplied. The importer accepts all 120 restaurants and 3,000 dishes with original IDs; the official intent runner evaluates all 40 sample requests. Original files stay out of the public repository. The default without an external catalogue is synthetic; see [Data setup](docs/DATA.md) for file or private PostgreSQL mode and measured results. Never rely on these fixtures for real dietary advice. Local organizer evaluation: **35/40 strict successes (87.5%), 0/40 observed violations, 2.60 mean tool calls, 16 ms mean local latency, $0 model cost (rules-only).** Five literal expectations fail safely; see the linked evaluation notes. No hidden-test or Groq-based score is claimed.

## Run locally

Use Node.js 24 and npm.

```sh
npm ci
npm start
```

Open [Genie](http://localhost:3000). New visitors land on the separate login page, with links to sign up or explicitly continue as a guest. On the first account sign-in, Twiggy asks for city, diet, allergens and budget on a dedicated preferences page. Returning users and demo guests go straight to chat. After login, the browser uses an HttpOnly session cookie; logging out revokes it. Editing the profile clears the cart and any pending confirmation.

1. In Bengaluru try “Order a dosa”, then “make it two”. If the total exceeds your budget the cart stays unchanged. Ask for a fresh preview.
2. Check the preview and say “yes”. Watch status updates in chat or open Orders.
3. Try “my usual” with an empty cart to repeat the latest uncancelled order.
4. Try “Show me something under ₹250” and then “the second one”. Asking to browse leaves the cart unchanged. Meal suggestions change with the time in India.
5. Select **Start group order** in a populated cart. Create a link and open it in a separate browser session. A guest can add dishes for 30 minutes. The host can stop sharing at any time. Each addition invalidates the previous confirmation.

Voice input uses opt-in microphone recording and Groq Whisper transcription when configured. Tap the microphone to start, tap again to transcribe; review the editable draft before sending. The server does not store audio. Toggle spoken responses with the speaker icon. Limited Hinglish examples include “ek teekha biryani”, “do teekhe biryani 500 rupaye ke andar, peanuts nahi” and “haan”.

## Google sign-in (optional)

Create a **Web application** OAuth client in [Google Auth Platform](https://console.cloud.google.com/auth/clients). Add the exact authorized redirect URI
`https://twiggy-genie-pink.vercel.app/auth/google/callback`; for local testing add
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
BASE=https://twiggy-genie-pink.vercel.app
curl -sS "$BASE/api/eval/token" -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanuts"],"city":"Bengaluru","budget":500}'
```

The response is `{"token":"..."}`. The other diet values are `jain`, `eggetarian` and `nonveg`. Cities include Bengaluru, Mumbai, Delhi, Hyderabad, Pune and Chennai. An optional address defaults to City centre.

In MCP Inspector select **Streamable HTTP**, URL `https://twiggy-genie-pink.vercel.app/mcp`, and supply the header `Authorization: Bearer <token>`. Connect and list tools. MCP Inspector CLI 2.20.0 was tested locally with tools/list and view_cart. The tests use the official remote SDK client in [client.js](client.js); Genie uses the SDK’s in-process transport and the same registered tools in [server.js](server.js).

| Tool               | Example arguments                                         |
| ------------------ | --------------------------------------------------------- |
| search_restaurants | `{"veg":true,"max_price":299,"max_eta":30,"min_spice":3}` |
| get_menu           | `{"restaurant_id":"R001"}`                                  |
| add_to_cart        | `{"dish_id":"D0001","quantity":1}`                         |
| view_cart          | `{}`                                                      |
| preview_order      | `{}`                                                      |
| place_order        | `{"confirmation_id":"<from preview_order>"}`              |
| track_order        | `{"order_id":"<from place_order>"}`                       |
| cancel_order       | `{"order_id":"<from place_order>"}`                       |

The example IDs R001 and D0001 are from the organizer catalogue in Bengaluru. For other cities or the synthetic demo, use IDs returned by search and menu. Guests can set the address to `Home @ 12.9716,77.5946` or a bare latitude and longitude. Restaurants with coordinates use that pin for ETA. Free-text addresses use the selected city centre. No address is sent to a geocoder.

Show the preview to the buyer and wait for explicit consent before calling place_order. Above ₹2,000, the first call requests another approval. Ask again, then repeat with the same id and `second_confirmation: true`. If a confirmation expires or the cart changes, preview again.

Search returns up to five matching dishes per open restaurant. Use get_menu for the complete safe selection. Optional filters include query, cuisine, diet, exclude_allergens, min_rating and max_spice. Prices are rupees, ETA is in minutes and spice is 0–5. Cart updates support `mode: "set"`, quantity zero for removal and `replace_id` for atomic swaps. Use `additional` for atomic additions such as `{"dish_id":"D0001","additional":[{"dish_id":"D0005","quantity":1}]}`. One restaurant per cart.

## Groq chat (optional for local testing)

Set `GROQ_API_KEY` in the web service's Environment settings. `GROQ_MODEL` is optional and defaults to the tool-capable `openai/gpt-oss-20b`. Without a key, Genie runs its deterministic parser. Groq handles requests the parser does not recognize and can only propose a food lookup or clarification. Checkout and dietary checks stay in the app. The current unrecognized chat text goes to Groq, but saved profile details, menu descriptions, cart and confirmation IDs are not sent. Use fictitious data and avoid sharing private details in chat. Requests are bounded by a timeout and per-process limits; on provider errors, Genie falls back to clarification. The README's original score is rules-only; provider unit tests use a mock. The [independent hosted check](docs/JUDGE.md#verify-the-ai-separately) records provider usage and fallback outcomes separately.

For an intentional Groq evaluation, set `TWIGGY_EVAL_USE_MODEL=1` and supply `INPUT_USD_PER_MILLION` and `OUTPUT_USD_PER_MILLION`. Missing token counts or rates for reported model calls produce a null cost. Never commit a provider key.

### Try a craving

- **Something sweet but light**: see up to three real catalogue options with a reason, price and ETA. Genie checks the saved diet, allergens and budget and leaves the cart untouched.
- **Make it creamy**: refine those suggestions without resetting the limits. Choose an option to add it and get a preview; ordering still needs a separate confirmation.
- Groq (when configured) classifies ambiguous craving language and may prompt for a specific style. It only sees the current text and tentative taste/style labels. The app ranks the dish results; it does not invent sugar, nutrition or allergen information.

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
# Only for an authorized simulator. Creates test users and a cancelled simulated order.
npm run verify -- https://twiggy-genie-pink.vercel.app
# With Chromium installed, using an isolated local server
CHROMIUM=/usr/bin/chromium npm run smoke
```

Use the supplied v1 ZIP for the organizer score and separate multi-turn checks. The official runner exits 1 if any literal expectation fails. The two follow-up scripts use disposable local accounts and leave the official score unchanged.

```sh
TWIGGY_DATA=./private-data node official-eval.js ./private-data/intents.json
TWIGGY_DATA=./private-data node scripts/check-chat.js
TWIGGY_DATA=./private-data node scripts/check-checkout.js
TWIGGY_DATA=./private-data node official-safety.js
```

The targeted chat suite passed 24/24 checks on the v1 catalogue. In a separate follow-up run, all 15 previews produced matching receipts after consent. For the other 25 requests, a follow-up “yes” could not place an order. These local checks are separate from the official score.

The automated tests cover real client negotiation and schemas, auth, isolation, diet, allergies, closed restaurants, stale and replayed confirmations, price limits, double approval, cancellation and the simulator. The Chromium smoke test captures two viewport sizes and checks mobile checkout, live status and a second browser adding to a group cart.

| Local rules-only synthetic suite             | Result |
| ----------------------------------------- | -----: |
| Tasks passed                              |  40/40 |
| Tasks with detected constraint violations |      0 |
| Mean MCP calls per task                   |  3.425 |
| Mean latency per task                     |  21 ms |
| Model API cost                            |     $0 |

The Docker build runs the tests and synthetic evaluations in an isolated stage. A failed case stops the build. The harness starts an isolated in-memory service, creates one account per case and sends all turns through HTTP chat and its in-process MCP client. Timing excludes setup, account creation, final verification and the cosmetic streaming delay. It includes all turns in a task. Cost excludes compute and hosting. The checks cover the assertions encoded for each case, not every possible natural-language interpretation.

The first run passed 37/40. “Coffee” matched Filter Coffee House and selected a dosa. Genie now checks the requested food against the dish and cuisine after restaurant search. Preserving “peanut” in positive requests and normalizing “biriyani” fixed the other two failures.

## Vercel deployment

Vercel runs this Express app as a Node.js function. Deploy from the repository
root using the Express preset. Use an IPv4 Supabase transaction pooler DSN in
`DATABASE_URL` for Vercel. Supply it only as a server-side sensitive variable.
For a pre-created private schema, set `TWIGGY_SCHEMA_MANAGED=1`; apply
`db/schema.sql` and grant the runtime role access to the private schema first.
The HTML views are served by Express, while Vercel serves static assets.
Cart, auth and chat state live in PostgreSQL, so they work across function
instances. Live status streams reconnect; order status advances when queried.

Set `GROQ_API_KEY` on Vercel to enable Groq. With Google OAuth, update the exact
authorized redirect URI to the Vercel production origin followed by
`/auth/google/callback`, and set `TWIGGY_PUBLIC_ORIGIN` to that origin before
enabling Google. The MCP and evaluator paths remain `/mcp` and `/api/eval/token`.

## Deployment

Use a single Node 24 service with TLS termination and unbuffered streaming responses. Set these values in Render rather than committing them:

| Variable           | Purpose                                                                                                                                                                                                            |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `DATABASE_URL`     | Supabase **Session pooler** PostgreSQL connection string (port 5432). Copy it from **Connect** and replace the password placeholder with the URL-encoded database password. Do not use a Supabase browser API key. |
| `SUPABASE_CA_CERT` | The database CA PEM from Supabase if it is not already trusted by Node. TLS verification stays enabled.                                                                                                            |
| `GROQ_API_KEY`     | Groq API key.                                                                                                                                                                                                      |
| `GROQ_MODEL`       | Optional Groq tool-capable model override.                                                                                                                                                                         |

On first boot Twiggy creates its own private schema (`db/schema.sql`), not public tables. The configured database role needs permission to create and own that schema. Use an empty app project or a project you explicitly intend to use for Twiggy. The old SQLite demo database is **not** imported; this switch starts new sessions and orders. Use `TWIGGY_CATALOGUE_DB=1` for the private organizer catalogue on Vercel; local file imports remain supported. The auth cookies, MCP bearer contract, and eval token endpoint are unchanged. Use a fresh guest after the switch.

Local tests use an isolated in-memory PostgreSQL engine. Local development without `DATABASE_URL` uses PGlite with the `DB` directory (default `twiggy-pgdata`), not Supabase. The Docker volume below is for this local fallback.

```sh
docker build -t twiggy-genie .
docker run --rm -p 3000:3000 -v twiggy-data:/data twiggy-genie
```

The simulator is intended for demos. Login and guest provisioning have IP rate limits. Before production use add broader abuse protection, token rotation, backups and monitoring. See [ARCHITECTURE.md](ARCHITECTURE.md) for the trust boundaries and limitations.

### Browse restaurants and menus

Use **Browse restaurants**, or ask “Recommend restaurants under ₹300”, to see
open restaurants with matching dishes in your city. When configured, Groq
ranks a shortlist of already filtered catalogue restaurants; if it fails,
Genie uses the catalogue's deterministic ranking. The model can choose only
valid candidate IDs, never add an item or authorize checkout. **View menu**
opens dishes that fit your diet, allergens and remaining budget. Pick **Add**
on an item (or ask Genie for a dish at the selected restaurant), then review
and explicitly confirm the simulated order. Browse and menu selection alone
never change your cart.

### Customer browsing and checkout

The dedicated **Browse restaurants** catalogue lists available restaurants for the selected city and saved dietary preferences. Search restaurant names, cuisine or dishes, filter by cuisine, and sort by rating, ETA or starting price. Open a menu, compare its actual catalogue variants (price, spice, preparation time, rating and allergen tags), and add items without automatically starting checkout. Menu descriptions and portion sizes that are absent from the organizer dataset are not invented. The Cart's **Review order** button creates the confirmation preview; adding does not authorize an order. An active order cap is still enforced when adding or changing quantities, and errors are shown inline.

Conversational follow-ups such as "something similar from a different restaurant" and "keep my original budget" preserve the previous price and delivery-time constraints and refine the search, rather than treating the follow-up as a purchase. An independent new craving starts a new search. See `customer.test.js` for these regressions and `npm run smoke` for mobile catalogue and checkout checks.

### Picky eaters and unverified restrictions

Try “I hate onions and garlic, show something mild under ₹250” or “Make it crunchy, keep the same budget.” Genie treats taste and disliked ingredients as chat preferences; it excludes visible dish names mentioning dislikes, but cannot establish absence from a complete recipe. Requested crunchy texture has priority; if there is no crunchy match, Genie asks before offering other textures. Oiliness, portion details and nutrition values are not verified in the organizer catalogue.

Declared allergies and strict dietary requirements are never relaxed to find a match. When a strict ingredient cannot be verified (e.g. coriander), or the user asks for a severe-allergy/cross-contact guarantee, Genie blocks recommendations and checkout rather than treating an absent tag as proof of safety. This policy also applies to direct REST, MCP, and group-order additions. The existing profile editor explicitly resets chat-only restrictions when saved. Do not use this simulator for real allergy or medical dietary decisions: allergen tags are limited catalogue data, not restaurant verification.

Run targeted tests with npm test (picky.test.js). These cover soft dislikes, unknown exclusions, severe allergy warnings, direct cart rejection and impossible budgets.
