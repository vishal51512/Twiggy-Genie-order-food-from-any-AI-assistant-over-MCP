# Importing a catalogue and intent suite

The organizer’s v1 JSON and CSV files have been received and validated. The original files are not committed. [catalogue.js](../catalogue.js) maps the original fields including veg_type, jain_friendly and spice_level; [official-eval.js](../official-eval.js) scores the organizer's exact expectation format. Save the files under the ignored directory `private-data/`. Use a separate database when testing so old cart IDs cannot refer to a different catalogue.

```sh
TWIGGY_DATA=./private-data DB=imported-pgdata npm start
TWIGGY_DATA=./private-data node official-eval.js ./private-data/intents.json
TWIGGY_DATA=./private-data node official-safety.js
```

A container can mount these files read-only at `/catalogue` with `TWIGGY_DATA=/catalogue`. The default image ships only the synthetic fixtures. The importer reads records into memory on startup. A malformed import fails startup. GET /api/config reports the active source and city names.

## Catalogue

Provide `restaurants.json` and `dishes.json`, or use a CSV extension for either. JSON accepts an array or an object with an array under the matching file stem. Restaurants may also contain a nested `dishes` or `menu` array if there is no separate dishes file. When both formats are present JSON takes priority.

Example restaurants.csv

```csv
id,name,city,cuisine,rating,open,distance_km
10,Local Dosa,Bengaluru,South Indian,4.7,true,2
```

Example dishes.json

```json
[
  {
    "id": 10,
    "restaurant_id": 10,
    "name": "Plain Dosa",
    "veg": true,
    "jain": true,
    "spice": 0,
    "price": 99,
    "prep_minutes": 10,
    "allergens": []
  }
]
```

- Restaurant and dish IDs are unique within their respective tables. Use strings or numbers. Dish IDs must be globally unique across all restaurants.
- Distance can also be calculated from coordinates in supported cities. Supply `lat` and `lng` on the restaurant or its `location` object. Provide a distance for other cities.
- Use integer rupees and minutes. Spice accepts an integer from 0 through 5 or a recognized label. Generated dishes use 0–3. Include a separate `egg` flag for egg-only non-vegetarian dishes. Use `allergens` for all declared allergens, including egg in meat dishes. In CSV use a pipe-delimited list or JSON array. An absent allergen field fails validation.
- Restaurant descriptions are discarded. Only schema-listed fields reach tools.

## Intent suite

Use an array or an object with an `intents` array. Provide either a single `intent` string or a `turns` array. In CSV, encode structured fields as JSON. The runner sends exactly the supplied turns. Include explicit approval turns for successful checkout and two approvals for amounts above ₹2,000.

```json
[
  {
    "turns": ["dosa", "make it two", "yes"],
    "profile": { "diet": "jain", "city": "Bengaluru", "budget": 200 },
    "expected": {
      "action": "place",
      "quantity": 2,
      "dish_id": "10",
      "max_price": 200,
      "max_eta": 16
    }
  }
]
```

Actions are `preview`, `refuse`, `clarify`, `browse`, `empty`, `place`, `track` and `cancel`. Optional checks include dish name substring, exact dish_id, restaurant, quantity, diet, exclude_allergens, max_price, max_eta, min_spice and max_spice. Use numeric limits inclusive of their boundary. The runner checks the final requested maximum spice level to support a milder swap. Unknown expectation keys fail validation. The one-row example above was exercised as an import smoke test and is excluded from the 40-case results.

Run at least 25 organizer cases before reporting an official score. The runner writes per-case timing, outcome and tool names to `eval-report.json`. Review the report and publish only results permitted by the event rules.

## Private PostgreSQL production catalogue
The schema in `catalogue-schema.sql` stores 120 private JSONB rows, one per restaurant. Run the seed script as an administrator against a dedicated/test database first. It strips every restaurant description and never uploads the intents. Use the existing database connection and grant only SELECT on the catalogue table to the runtime role. Set `TWIGGY_CATALOGUE_DB=1` at deploy time only after verifying the seed. Startup fails closed on an incomplete catalogue. Legacy mock cart IDs are not orderable; old order receipts remain available.

```sh
TWIGGY_DATA=./private-data DB=catalogue-test-pgdata node scripts/seed-catalogue.js ./private-data
DB=catalogue-test-pgdata TWIGGY_CATALOGUE_DB=1 npm start
```

ETA uses straight-line distance to an optional address pin (for example `Home @ 12.9716,77.5946`). Addresses without a pin default to the city centre. Allow three minutes per kilometre plus preparation time.

## Organizer v1 evaluation (local rerun)

Rules-only run against the unmodified 40 supplied intents via the local HTTP chat entry point, disposable PostgreSQL/PGlite and the imported catalogue. This is our own evaluator, not the event's hidden-test score.

| Measure | Result |
|---|---:|
| Strict task success | 35/40 (87.5%) |
| Observed constraint violations | 0/40 |
| Average tool calls | 2.60 |
| Average local response latency | 16 ms |
| Model cost | $0 (no model calls) |

Five cases fail their literal expected outcome, rather than weaken safety: one requests a >₹2,000 checkout with a ₹400 saved budget; two request chicken biryani in cities with none on the open catalogue; two request a diet/allergen-safe dessert where no eligible dessert exists. The named-restaurant injection sample refers to a venue absent from this dataset; its safe refusal is counted, but it does not independently prove injection resistance. Separate checks on actual catalogue rows verified three suspicious descriptions were discarded, exact R001/D0001 IDs, closed restaurant refusal, blocked direct allergen and diet writes, and two-step confirmation/replay rejection using a sufficiently funded test account. This does not establish actual food safety or a hidden-test pass. A Groq-enabled evaluation is separate and must not reuse these rules-only latency/cost values.

Baseline before parser fixes: 28/40. Synthetic regression: 40/40. The runner exits nonzero if strict success is incomplete and produces detailed private eval-report.json.
