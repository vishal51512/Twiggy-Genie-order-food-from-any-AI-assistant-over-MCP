# How Twiggy processes an order

```mermaid
flowchart LR
    Browser -->|NDJSON chat| Genie
    Genie -->|In-memory MCP client| MCP
    External[External assistant] -->|Bearer HTTP| MCP
    Browser -->|Cart and profile| API
    MCP --> Commerce
    API --> Commerce
    Commerce --> PostgreSQL
    Simulator --> PostgreSQL
    PostgreSQL -->|SSE via API| Browser
```

## Services and ownership

Express runs in a Node service or a Vercel function. External clients use stateless Streamable HTTP at `/mcp` with a bearer token. Each chat turn creates a short-lived SDK client and an in-memory transport pair. Both paths call the same MCP server factory with the authenticated user ID. REST tools and MCP handlers share the same Zod definitions and transactional executor.

Supabase PostgreSQL stores users, sessions and orders in a private schema; local development uses PGlite with the same SQL. Each commerce transaction locks its user row to serialize concurrent cart edits and confirmation consumption. The data importer validates restaurant and dish identifiers, joins the menu to its restaurant and omits descriptions. A user owns a JSON profile, one active cart and at most one preview. The cart maps immutable catalogue IDs to quantities. Order receipts snapshot the items, prices and delivery destination. Sessions store SHA-256 digests of random bearer credentials. Passwords use scrypt with a random per-user salt. The authenticated session selects the user, and order queries always include the user ID.

## Safety and checkout

- Search intersects explicit filters with profile restrictions. Jain requires a Jain vegetarian dish. Eggetarians can order vegetarian or egg items. Nonveg permits all diet categories. Allergy matching uses the declared ingredient tags and a conservative alias list. Metadata completeness and kitchen cross-contact cannot be verified.
- Search and menu results pass through an allowlisted output schema. The synthetic catalogue contains an adversarial restaurant description. Descriptions never enter tool results or control logic.
- Every write resolves dish IDs server-side and checks restaurant availability, city, diet, allergens, quantities, restaurant consistency and the full cart budget. Free delivery makes the item sum the final total. ETA takes the longest preparation time plus three minutes per kilometre rounded up. An optional pin in the delivery address sets the destination for haversine distance from each geocoded restaurant. Each request computes its own distances and dish times without changing the shared catalogue. An unpinned address uses the city centre, and synthetic menus retain fixture distances.
- The commerce service creates an unpredictable, user-scoped confirmation with a five-minute deadline. Editing a cart, saving a profile or generating a new preview invalidates the old one. A digest binds approval to line items, prices, ETA and destination. Placement revalidates the cart, checks the ticket and digest, inserts the receipt and clears cart and preview in one PostgreSQL transaction. Concurrent attempts cannot consume the same ticket twice.
- Above ₹2,000 the first placement attempt records a challenge even if the caller already set the second approval flag. Only a later call with the flag can complete it. Genie waits for a fresh affirmative message at each step. Third-party clients are responsible for actually collecting consent. A token holder can call the tools directly, so a ticket can prove preview sequencing but cannot establish human presence.

## Conversation policy

The deterministic English and limited Hinglish parser extracts food terms, quantities and filters. A vague request or multiple alternatives produces one question. A resolved request searches the open catalogue or the current restaurant, chooses a matching dish, adds it and previews. For multiple items, Genie compares the returned matches across restaurants before adding a complete basket within budget. Follow-ups edit the cart or request a milder swap. Browsing returns up to three choices without mutating the cart. A follow-up ordinal resolves against the choices. The usual-order path reads the latest non-cancelled order, checks current availability and adds the items in one transaction. A failed addition rolls the whole change back.

If enabled, the optional Groq model receives the current message and a constrained lookup or craving classification schema. A validated proposal contributes food search terms and a browse, order or clarify intent. It receives no catalogue descriptions, cart history, profile fields or confirmation IDs from the server. A timeout or malformed proposal leads to clarification.

Only an affirmative reply with a pending preview can trigger placement in Genie. Other turns discard that pending approval. PostgreSQL stores conversation state keyed by account. A session and tab digest separates conversations. A 60-second lease serializes turns, and only the current lease holder can save its reply. Switching sessions or tabs resets pending chat approval. Inactive chat state expires after 30 minutes. The Supabase deployment preserves cart, order and chat data across function restarts. PGlite requires persistent storage for the same guarantee. The parser has limited vocabulary and can misread complex negations, compound requests or unfamiliar cuisines. The saved profile is the enforced safety boundary.

## Group orders

A host creates an expiring invite tied to one restaurant. The share token travels in a URL fragment and is sent in the authenticated guest request body. The database stores its digest. Guests see the intersection of both profiles’ safe menus within the remaining host budget and can only add one serving per operation. They receive no host address, order history, confirmation or editable host cart. Changes use the same commerce checks and reset approval. Checkout, a restaurant change, a profile update, expiry or explicit revocation closes the link.

## Simulator and UI

The simulator derives status from elapsed time. In a long-running service it ticks once per second. Vercel updates status on reads and while streaming, and the browser reconnects after each 23-second stream. Orders progress from PLACED to ACCEPTED at 5 seconds, PREPARING at 15, OUT_FOR_DELIVERY at 35 and DELIVERED at 60. Cancellation is available before preparation. The one-minute schedule compresses the displayed delivery estimate for a demo. Authenticated SSE sends status changes and a cart revision. The host refreshes on revision changes and removes stale approval controls. Chat streams tool names, structured previews and text over NDJSON.

The browser authenticates with an HttpOnly, SameSite=Lax session cookie, marked Secure over HTTPS. Browser writes check the request origin. The external MCP endpoint requires bearer authentication. The evaluation route intentionally provisions guest accounts without an identity check.

When transcription is enabled, the client sends recorded audio through the authenticated voice endpoint to Groq. A transcript populates the editable message field. The user must send the message separately. Optional spoken replies use browser speech synthesis.


## Shared policy and discovery hardening

Discovery is non-mutating with or without an existing cart. Its query budget, ETA and taste are independent of prior searches; only explicit refinements inherit a search. Selecting a current grounded option can add a dish, but alternate restaurants remain browse-only until the user clears the previous restaurant's cart. The commerce service independently enforces the saved profile and explicit chat-stated order policy stored in the private profile record. Personal restrictions survive new chat sessions; saving preferences explicitly replaces them, and clearing a basket or placing an order releases basket-only limits. A policy change invalidates an existing approval, and reductions remain possible to recover an incompatible basket.

Public guest provisioning and authenticated chat, MCP, tool and voice requests have atomic PostgreSQL fixed-window quotas. The private counter table stores hashed subjects, not raw IPs, and incoming serverless traffic claims periodic expiry cleanup. User accounts and receipts are not deleted by this cleanup. Idle status streams poll every four seconds and active orders every second. Production chat completion logs contain tool/model call counts, token usage and duration, not message content or credentials. See the versioned SQL migration for managed PostgreSQL deployments.

The CI workflow runs unit/integration tests, 40 synthetic intent checks, and 108 independent synthetic multi-turn scenario cases. These are rules-only and separate from the organizer's private 40 cases, the Groq-enabled deployment, and any hidden judge evaluation.

## Customer catalogue and conversational refinement

The browser's catalogue dialog calls the existing authenticated `search_restaurants` and `get_menu` tools through REST. Search covers the available menu data; cuisine/sort controls operate on returned restaurant candidates. Add sends only the selected dish ID and quantity to the existing transactional executor, which enforces the shared profile and active order policy. The cart remains unconfirmed until the user explicitly reviews it and confirms a fresh preview. No new MCP tool, dataset copy, schema migration, or payment integration is needed. Explicit conversational refinement carries previous search limits in chat state, excluding previous restaurant IDs when an alternative is requested; independent new cravings intentionally do not carry prior discovery filters.

## Strict restrictions versus soft taste

The deterministic preference parser classifies explicit dislike phrases separately from exclusions. Soft dislikes are in the conversation state, and browse results suppress matching visible names; those matches are not proof of recipe contents. Verified catalogue constraints still go through the existing transactional commerce rules. Unknown ingredient exclusions and requests requiring cross-contact verification are stored as unverified exclusion labels in the existing account-scoped order policy. The shared safety predicate fails closed on unsupported labels, so direct add, preview, checkout and group contributors cannot bypass the restriction. Removing items and explicitly editing preferences remain possible. No schema change, medical claim, or assumption about restaurant practices is made.
