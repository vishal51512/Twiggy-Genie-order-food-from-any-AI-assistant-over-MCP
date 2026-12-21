# How Twiggy processes an order

```mermaid
flowchart LR
    Browser -->|NDJSON chat| Genie
    Genie -->|SDK client| MCP
    External[External assistant] -->|Bearer HTTP| MCP
    Browser -->|Cart and profile| API
    MCP --> Commerce
    API --> Commerce
    Commerce --> SQLite
    Simulator --> SQLite
    SQLite -->|SSE via API| Browser
```

## Services and ownership

One Node process serves the static web client, REST routes, stateless Streamable HTTP MCP and the status simulator. Genie connects back to /mcp using the official SDK with the caller's token. Every MCP request gets its own server and transport. REST tools and MCP handlers share the same Zod definitions and transactional executor.

SQLite stores users, sessions and orders. A user owns a JSON profile, one active cart and at most one preview. The cart maps immutable catalogue IDs to quantities. Order receipts snapshot the items, prices and delivery destination. Sessions store SHA-256 digests of random bearer credentials. Passwords use scrypt with a random per-user salt. The authenticated session selects the user, and order queries always include the user ID.

## Safety and checkout

- Search intersects explicit filters with profile restrictions. Jain requires a Jain vegetarian dish. Eggetarians can order vegetarian or egg items. Nonveg permits all diet categories. Allergy matching uses the declared ingredient tags and a conservative alias list. Metadata completeness and kitchen cross-contact cannot be verified.
- Search and menu results pass through an allowlisted output schema. The synthetic catalogue contains an adversarial restaurant description. Descriptions never enter tool results or control logic.
- Every write resolves dish IDs server-side and checks restaurant availability, city, diet, allergens, quantities, restaurant consistency and the full cart budget. Free delivery makes the item sum the final total. ETA takes the longest preparation time plus three minutes per kilometre rounded up. Distances are fixture values relative to a city centre. Addresses are delivery labels.
- The commerce service creates an unpredictable, user-scoped confirmation with a five-minute deadline. Editing a cart, saving a profile or generating a new preview invalidates the old one. Placement revalidates the cart, checks the ticket, inserts the receipt and clears cart and preview in a single immediate transaction. Concurrent attempts cannot consume the same ticket twice.
- Above ₹2,000 the first placement attempt records a challenge even if the caller already set the second approval flag. Only a later call with the flag can complete it. Genie waits for a fresh affirmative message at each step. Third-party clients are responsible for actually collecting consent. A token holder can call the tools directly, so the ticket proves preview sequencing, not human presence.

## Conversation policy

The deterministic English and limited Hinglish parser extracts food terms, quantities and filters. A vague request or multiple alternatives produces one question. A resolved request searches the open catalogue or the current restaurant, chooses a matching dish, adds it and previews. Follow-ups edit the cart or request a milder swap. The usual-order path reads the latest order and re-adds dishes through the same checks. Each addition is independent, so a partially incompatible repeat may leave an incomplete cart.

Only an affirmative reply with a pending preview can trigger placement in Genie. Other turns discard that pending approval. Conversation state is held in process per account, with one active chat turn at a time. A restart loses the conversation and requires a fresh Genie preview. Cart and order data persist. The parser has limited vocabulary and can misread complex negations, compound requests or unfamiliar cuisines. The saved profile is the enforced safety boundary.

## Simulator and UI

The simulator derives status from elapsed time once per second. Orders progress from PLACED to ACCEPTED at 5 seconds, PREPARING at 15, OUT_FOR_DELIVERY at 35 and DELIVERED at 60. Cancellation is available before preparation. The one-minute schedule compresses the displayed delivery estimate for a demo. Authenticated SSE sends changes for the latest order. Chat streams tool names, structured previews and text over NDJSON.

The browser keeps its bearer in local storage. Use HTTPS and trusted scripts. The evaluation route intentionally provisions guest accounts without an identity check. The single-instance design requires persistent disk and a writable data directory.
