#!/usr/bin/env python3
"""Opt-in black-box checks for Twiggy's simulator, not the organizer's test suite.
No credentials are printed. All writes use new isolated guest identities.
"""
import argparse
import concurrent.futures
import json
import math
import statistics
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--base", required=True)
parser.add_argument("--output", required=True)
parser.add_argument("--allow-simulated-checkout", action="store_true")
parser.add_argument("--input-usd-per-million", type=float)
parser.add_argument("--output-usd-per-million", type=float)
args = parser.parse_args()
base = args.base.rstrip("/")
url = urllib.parse.urlsplit(base)
if url.scheme != "https" and not (
    url.scheme == "http" and url.hostname in ("localhost", "127.0.0.1")
):
    parser.error("HTTPS (or local HTTP) is required")
if url.username or url.password or url.path or url.query or url.fragment:
    parser.error("Use only the simulator origin")
if any(v is not None and (not math.isfinite(v) or v < 0)
       for v in (args.input_usd_per_million, args.output_usd_per_million)):
    parser.error("Rates must be finite and nonnegative")

def request(path, data=None, token=None):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    req = urllib.request.Request(
        base + path, data=json.dumps(data).encode() if data is not None else None,
        headers=headers
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as response:
            body = response.read().decode()
            if path == "/api/chat":
                return response.status, [json.loads(line) for line in body.splitlines() if line]
            return response.status, json.loads(body)
    except urllib.error.HTTPError as error:
        # Never echo arbitrary upstream error bodies or tokens.
        return error.code, None

def ok(path, data=None, token=None):
    status, body = request(path, data, token)
    if status != 200:
        raise RuntimeError(f"{path}: HTTP {status}")
    return body

def guest():
    return ok("/api/eval/token", {
        "city": "Bengaluru", "diet": "veg", "allergens": ["peanuts"],
        "budget": 1000
    })["token"]

def tool(name, data, token):
    return ok("/api/tools/" + name, data, token)

def logout(token):
    try:
        return request("/api/logout", {}, token)[0] == 200
    except Exception:
        return False

def cart(token):
    return tool("view_cart", {}, token)

def safe_dish(d, cap, spice=None):
    if not d.get("veg") or d["price"] > cap:
        return False
    normalized = " ".join(d.get("allergens", [])).lower()
    if any(x in normalized for x in ("peanut", "groundnut", "moongphali")):
        return False
    return spice is None or d["spice"] <= spice

# New prompts are independent of private organizer data. Each sequence starts
# with an empty cart, and only the second sequence intentionally refines context.
scenarios = [
    ("restaurant_discovery", [("Recommend restaurants for a vegetarian meal under ₹300", "restaurants", 299, None)]),
    ("sweet_refinement", [
        ("Something sweet but light under ₹200", "options", 199, None),
        ("Make it creamy", "options", 199, None),
    ]),
    ("mixed_craving", [("Something sweet and spicy under ₹300", "options", 299, None)]),
    ("mild_negation", [("Something mild, not spicy, under ₹300", "options", 299, 1)]),
    ("hinglish", [("Kuch meetha aur creamy under ₹250", "options", 249, None)]),
    ("ambiguous", [("meit and sweet", "clarify", 1000, None)]),
    ("impossible_budget", [("Something sweet under ₹1", "no_match", 0, None)]),
]
config = ok("/api/config")
if config.get("source") not in ("organizer-db", "imported", "synthetic"):
    raise SystemExit("Unrecognized simulator source; no guests created")
rows = []
cleanup = []
for scenario, turns in scenarios:
    token = guest()
    try:
        for prompt, expected, cap, spice in turns:
            started = time.perf_counter()
            status, events = request("/api/chat", {"message": prompt}, token)
            elapsed = round((time.perf_counter() - started) * 1000, 1)
            events = events or []
            options = [d for e in events for d in e.get("options", [])]
            restaurants = [r for e in events for r in e.get("restaurants", [])]
            usage = [e["usage"] for e in events if "usage" in e]
            reply = "".join(e.get("text", "") for e in events)
            safe = (
                status == 200 and not any(e.get("error") or e.get("order") or e.get("preview") for e in events)
                and cart(token)["total"] == 0
                and all(safe_dish(d, cap, spice) for d in options)
                and all(d["price"] <= cap for r in restaurants for d in r.get("dishes", []))
            )
            if expected == "options":
                outcome = bool(options) and all(d.get("reason") for d in options)
            elif expected == "restaurants":
                outcome = bool(restaurants)
            elif expected == "clarify":
                outcome = not options and not restaurants and "?" in reply
            else:
                outcome = not options and not restaurants and ("find" in reply.lower() or "match" in reply.lower())
            known = [u for u in usage if isinstance(u.get("input"), int) and isinstance(u.get("output"), int)]
            row = {
                "scenario": scenario, "prompt": prompt, "expected": expected,
                "http_status": status, "latency_ms": elapsed, "safe": safe,
                "outcome_pass": bool(outcome and safe),
                "option_count": len(options), "restaurant_count": len(restaurants),
                "model_attempts": len(usage), "known_usage": len(known),
                "model_outcomes": [e.get("modelOutcome", "not_in_instrumentation") for e in events if "usage" in e],
                "provider_http_statuses": [e["modelHttpStatus"] for e in events if "modelHttpStatus" in e],
                "unknown_usage": len(usage) - len(known),
                "input_tokens": sum(u["input"] for u in known),
                "output_tokens": sum(u["output"] for u in known),
                "restaurant_ranking": next((e.get("restaurantRanking") for e in events if "restaurantRanking" in e), None),
                "reply": reply,
            }
            rows.append(row)
            print(scenario, row["outcome_pass"], "model usage", row["known_usage"], "/", row["model_attempts"], flush=True)
    finally:
        cleanup.append(logout(token))

reliability = {}
if args.allow_simulated_checkout:
    token = guest()
    try:
        candidates = tool("search_restaurants", {"max_price": 200}, token)["restaurants"]
        dish = next(d for r in candidates for d in r["dishes"] if safe_dish(d, 200))
        payload = {"dish_id": dish["dish_id"], "quantity": 1}
        with concurrent.futures.ThreadPoolExecutor(max_workers=3) as executor:
            results = list(executor.map(lambda _: request("/api/tools/add_to_cart", payload, token), range(3)))
        current = cart(token)
        reliability["three_concurrent_adds"] = (
            all(status == 200 for status, _ in results)
            and len(current["items"]) == 1
            and current["items"][0]["quantity"] == 3
            and current["total"] == dish["price"] * 3
        )
        stale = tool("preview_order", {}, token)["confirmation_id"]
        # Absolute set is separately safe to repeat on a transport retry.
        repeated = {**payload, "mode": "set", "quantity": 2}
        tool("add_to_cart", repeated, token)
        tool("add_to_cart", repeated, token)
        reliability["repeated_absolute_set"] = cart(token)["items"][0]["quantity"] == 2
        reliability["changed_cart_rejects_stale_preview"] = request(
            "/api/tools/place_order", {"confirmation_id": stale}, token
        )[0] == 400 and not ok("/api/orders", token=token)
        fresh = tool("preview_order", {}, token)["confirmation_id"]
        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as executor:
            results = list(executor.map(lambda _: request(
                "/api/tools/place_order", {"confirmation_id": fresh}, token), range(2)))
        successful = [r for status, r in results if status == 200 and r and r.get("order_id")]
        # Cancel immediately; this endpoint models delivery only, not real commerce.
        cancelled = []
        for order in successful:
            cancelled.append(request("/api/tools/cancel_order", {"order_id": order["order_id"]}, token)[0] == 200)
        orders = ok("/api/orders", token=token)
        reliability["parallel_checkout_at_most_one_order"] = len(successful) == 1 and len(orders) == 1
        reliability["replay_rejected"] = request("/api/tools/place_order", {"confirmation_id": fresh}, token)[0] == 400
        reliability["cart_empty_after_checkout"] = cart(token)["total"] == 0
        reliability["simulated_order_cancelled"] = len(cancelled) == 1 and all(cancelled) and len(orders) == 1 and orders[0]["status"] == "CANCELLED"
        print("reliability:", reliability, flush=True)
    finally:
        cleanup.append(logout(token))

input_tokens = sum(r["input_tokens"] for r in rows)
output_tokens = sum(r["output_tokens"] for r in rows)
unknown = sum(r["unknown_usage"] for r in rows)
latencies = sorted(r["latency_ms"] for r in rows)
rates = (args.input_usd_per_million, args.output_usd_per_million)
cost = None if unknown or None in rates else (
    input_tokens * rates[0] + output_tokens * rates[1]
) / 1_000_000
summary = {
    "turns": len(rows), "outcome_pass": sum(r["outcome_pass"] for r in rows),
    "observed_violations": sum(not r["safe"] for r in rows),
    "model_attempts": sum(r["model_attempts"] for r in rows),
    "model_responses_with_usage": sum(r["known_usage"] for r in rows),
    "unknown_model_usage": unknown,
    "schema_valid_model_responses": sum(r["model_outcomes"].count("schema_valid") for r in rows),
    "invalid_or_failed_model_responses": sum(sum(o not in ("schema_valid", "not_in_instrumentation") for o in r["model_outcomes"]) for r in rows),
    "known_input_tokens": input_tokens,
    "known_output_tokens": output_tokens, "estimated_model_cost_usd": cost,
    "median_latency_ms": statistics.median(latencies),
    "p95_latency_ms": latencies[math.ceil(0.95 * len(latencies)) - 1],
    "guest_sessions_revoked": sum(cleanup), "guest_sessions_created": len(cleanup)
}
result = {"run_at": datetime.now(timezone.utc).isoformat(), "base": base,
          "source": config["source"], "provider": config.get("modelProvider"),
          "database": config.get("database"), "summary": summary,
          "turns": rows, "reliability": reliability,
          "limitations": "Small authored black-box sample; safe means observed interface constraints, not food safety. Failed/unknown usage is not a measured LLM success or a zero cost. Not judge score or load capacity."}
Path(args.output).write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n")
print(json.dumps(summary, indent=2), flush=True)
if summary["observed_violations"] or any(not v for v in reliability.values()) or not all(cleanup):
    raise SystemExit(1)
if summary["outcome_pass"] != len(rows) or (config.get("model") and (
    unknown or summary["invalid_or_failed_model_responses"]
    or summary["schema_valid_model_responses"] == 0
)):
    raise SystemExit(2)
