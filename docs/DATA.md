# Importing a catalogue and intent suite

The organizer’s files have not been obtained. The following is the supported input format. If the downloaded field names or expectations differ, map them in [catalogue.js](../catalogue.js) and [eval.js](../eval.js) and keep the source fixtures unchanged. Save the files under the ignored directory `private-data/`. Use a separate database so old cart IDs cannot refer to a different catalogue.

```sh
TWIGGY_DATA=./private-data DB=imported-pgdata npm start
TWIGGY_DATA=./private-data npm run eval -- ./private-data/intents.json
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
