# Judge demo and independent verification

Twiggy Genie is a **simulated** food-ordering assistant. It does not take
payments or dispatch real orders. The canonical live link is
[twiggy-genie-pink.vercel.app](https://twiggy-genie-pink.vercel.app/).
The [remote MCP endpoint](https://twiggy-genie-pink.vercel.app/mcp)
implements the same eight typed tools as the browser chat. Review the
[architecture](../ARCHITECTURE.md) for the trust boundaries and
[organizer dataset evaluation](DATA.md) for the 40-case local score.

## Demonstrate the product

Open the live link signed out, choose Continue as guest, and use fictitious
addresses. Change the profile to vegetarian and a budget of ₹500. Browse a
spicy dish under ₹250, then ask for something sweet but light under ₹200.
Neither search is itself a cart mutation. Choose a dish deliberately; inspect
the preview and decide whether to confirm. It is safe to stop at preview.
Show that changing the cart invalidates its old ticket.

For MCP, use the [README](../README.md#connect-an-mcp-client) instructions to
mint a new isolated 24-hour bearer token for an inspector/client. Never
publish a token. List the eight tools and show the cart before and after
preview; the client must gather human consent before placing an order.

## Verify the AI separately

Run the independent black-box check with Python 3.10+; it has no dependencies
or provider secrets. Only run it against a Twiggy simulator you own or are
authorized to test. It creates isolated guest accounts, sends authored
English/Hinglish and multi-turn discovery prompts, checks the cart, and revokes
each session. It records returned model usage and response categories and
does **not** equate a provider response with an accurate or grounded answer.
The judge's private test cases and original dataset are not included.

```sh
python scripts/check-hosted.py --base https://twiggy-genie-pink.vercel.app \
  --output hosted-report.json
```

Add `--allow-simulated-checkout` only when authorized to create and cancel
one simulated order: this additionally tests concurrent additions, repeated
absolute quantity updates, rejection of stale confirmations, competing checkout
requests, replay rejection and final order count. These are small correctness
checks, not load tests. Expiry is covered by the isolated local suite
(`npm test`). Add explicit current provider
`--input-usd-per-million` and `--output-usd-per-million` rates for a
cost estimate only if usage is complete. Unknown usage has unknown cost.

The script fails if interface checks fail, and returns a separate nonzero status
if the configured model produces missing/failed usage or outcomes fail. Keep
reports local and do not publish secrets, private organizer cases or real user
data. Do not run repeatedly against production just to inflate test counts.

## AI and safety boundary

- Parser handles known inputs; Groq optionally interprets ambiguous cravings or
  proposes a ranking of already filtered restaurant IDs.
- Schema-valid model responses are advisory. The commerce layer verifies
  catalogue IDs, declared dietary/allergen tags, quantities, total price and
  consent. A schema-valid response alone does not establish accuracy.
- On an upstream error or invalid output, the model proposal is discarded.
  Usage and response categories are reported separately. A failed model call
  must never be counted as zero-cost successful inference.
- Recommendations are based on catalogue data, not guarantees about real food,
  nutrition or kitchen cross-contact. Safe refusals are preferable to relaxing
  dietary or checkout constraints.
- Duplicate placement with a consumed ticket is rejected. For a lost response,
  inspect order history rather than creating a new preview and approving again.
  Absolute quantity updates (`mode: "set"`) are repeatable; adding increments
  is not automatically idempotent. This is not a proof of exactly-once
  delivery under all network or process failures.

Current verified local dataset score remains 35/40 strict expectations and
zero observed policy violations; five literal expectations conflict with
the supplied catalogue or saved budget. Do not represent that rules-only
score as a Groq accuracy measurement or an official hidden-test result.

## 24 December pre-release hosted probe

The public Vercel deployment at commit `e6a03d8` reported
`organizer-db` and `supabase-postgres`. Measured by the above probe before
the telemetry enhancement:

| Check | Observed result |
| --- | --- |
| Authored discovery / refinement turns | 8/8 outcomes passed |
| Observed policy violations | 0/8 |
| Model attempts with returned token usage | 0/7 |
| Hosted median / p95 whole-turn latency | 3,337 / 5,046 ms |
| Small reliability assertions | 7/7 passed |
| Guest sessions revoked | 8/8 |

The Vercel runtime log confirmed a Groq HTTP 401 on restaurant ranking. All
seven model-call events reported unknown usage, so the observed chat passes
were fallback behaviour, not LLM-quality successes; provider cost is unknown.
Replace the rejected key in the deployment environment and rerun the probe
to evaluate genuine model-assisted results. The seven reliability assertions
included three concurrent increments, repeated absolute quantity set, stale
preview rejection, one simulated order from two competing placement
requests, replay rejection, empty post-checkout cart and cancellation.
No real payment or delivery occurred. These are a single small workload and
do not replace stress testing.
