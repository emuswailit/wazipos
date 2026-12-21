#!/usr/bin/env python3
"""
Build fixtures/demo_kenya_products.json: real products sold in Kenya, with photos, for the
demo catalogue (python manage.py load_demo_data). Standard library only; run from backend/:

    python scripts/build_kenya_products.py [--limit 400] [--out fixtures/demo_kenya_products.json]

Source: the Open Food Facts family of open databases (products tagged as sold in Kenya):
  Open Food Facts      food and drinks      https://world.openfoodfacts.org
  Open Beauty Facts    personal care        https://world.openbeautyfacts.org
  Open Products Facts  household and other  https://world.openproductsfacts.org
Data: Open Database License (ODbL). Photos: Creative Commons Attribution-ShareAlike (CC BY-SA),
by the projects' contributors. Each product keeps its source page and photo credit, and the
loader writes the credit into the product's description. Photos are NOT stored in the repo:
load_demo_data downloads them (cached in fixtures/demo_images/kenya/).

The databases have no prices: "retail" is an APPROXIMATE Kenyan shelf price (KES) from the pack
size and kind of product, good enough for demos only. Barcodes are the products' real ones
(616… = registered in Kenya). Everything loaded from this file is a DEMO product (is_demo),
which real businesses never see (core/demo.py).
"""

import argparse
import json
import re
import sys
import time
import urllib.parse
import urllib.request
from datetime import date

UA = "demo-catalogue-fixture-builder/1.0"
FIELDS = "code,product_name,product_name_en,generic_name,brands,quantity,categories_tags,image_front_url,image_url,countries_tags"
SOURCES = (
    ("Open Food Facts", "https://world.openfoodfacts.org"),
    ("Open Beauty Facts", "https://world.openbeautyfacts.org"),
    ("Open Products Facts", "https://world.openproductsfacts.org"),
)

# (category tag fragments, WaziPOS category, approx KES per kg or litre, minimum KES, expires_days)
RULES = (
    (("spirits", "whiskies", "whiskys", "vodkas", "gins", "rums", "brandies", "liqueurs"), "ALCOHOLIC DRINKS", 2600, 300, None),
    (("wines",), "ALCOHOLIC DRINKS", 1400, 600, None),
    (("beers", "lagers", "stouts", "ciders", "alcoholic-beverages"), "ALCOHOLIC DRINKS", 480, 180, None),
    (("energy-drinks",), "BEVERAGES", 550, 70, None),
    (("waters",), "BEVERAGES", 60, 30, None),
    (("sodas", "carbonated", "soft-drinks"), "BEVERAGES", 130, 50, None),
    (("juices", "nectars", "fruit-based-beverages"), "BEVERAGES", 260, 60, 120),
    (("coffees", "coffee"), "BEVERAGES", 1800, 150, None),
    (("teas", "tea-bags", "black-teas", "green-teas"), "BEVERAGES", 700, 60, None),
    (("malt-drinks", "malt-beverages"), "BEVERAGES", 380, 70, None),
    (("cocoa", "chocolate-drinks"), "BEVERAGES", 1100, 80, None),
    (("chocolates", "milk-chocolates", "confectioneries", "candies"), "FOODSTUFFS", 1300, 10, None),
    (("yogurts", "fermented-milk"), "FOODSTUFFS", 320, 50, 21),
    (("butters", "margarines", "spreads"), "FOODSTUFFS", 1000, 80, 120),
    (("cheeses",), "FOODSTUFFS", 1800, 200, 60),
    (("milks", "dairies", "dairy"), "FOODSTUFFS", 130, 35, 7),
    (("vegetable-oils", "cooking-oils", "oils", "fats"), "FOODSTUFFS", 330, 70, None),
    (("flours", "maize", "corn-flour", "wheat-flour", "ugali"), "FOODSTUFFS", 90, 60, None),
    (("rices",), "FOODSTUFFS", 210, 60, None),
    (("sugars",), "FOODSTUFFS", 170, 40, None),
    (("pastas", "noodles", "spaghetti"), "FOODSTUFFS", 320, 30, None),
    (("breakfast-cereals", "cereals", "oats", "porridge"), "FOODSTUFFS", 650, 80, None),
    (("biscuits", "cookies", "crackers", "wafers"), "FOODSTUFFS", 700, 20, None),
    (("snacks", "crisps", "chips", "nuts"), "FOODSTUFFS", 900, 20, None),
    (("breads",), "FOODSTUFFS", 160, 55, 5),
    (("sauces", "ketchup", "condiments", "mayonnaise"), "FOODSTUFFS", 500, 60, None),
    (("spices", "seasonings", "salts"), "FOODSTUFFS", 400, 20, None),
    (("jams", "honey", "peanut-butter"), "FOODSTUFFS", 900, 100, None),
    (("canned", "beans", "legumes"), "FOODSTUFFS", 350, 60, None),
    (("baby-foods", "infant"), "FOODSTUFFS", 2200, 200, None),
)
BEAUTY = ("PERSONAL CARE", 900, 150, None)       # Open Beauty Facts
HOUSEHOLD = ("HOUSEHOLD", 350, 40, None)         # Open Products Facts
DEFAULT_FOOD = ("FOODSTUFFS", 500, 30, None)


def get_json(url, tries=5):
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=60) as r:
                return json.loads(r.read().decode("utf-8"))
        except Exception as e:  # noqa: BLE001
            if i == tries - 1:
                print(f"  failed {url}: {e}", file=sys.stderr)
                return {}
            time.sleep(15 * (i + 1))


CACHE = {}


def fetch(base):
    if base in CACHE:
        return CACHE[base]
    out, page = [], 1
    while True:
        q = urllib.parse.urlencode({"countries_tags_en": "kenya", "page_size": 100, "page": page, "fields": FIELDS})
        data = get_json(f"{base}/api/v2/search?{q}")
        rows = data.get("products") or []
        out += rows
        if len(rows) < 100 or page >= 30:
            CACHE[base] = out
            return out
        page += 1
        time.sleep(8)  # the projects allow about 10 searches a minute


def size_of(quantity):
    """'500 ml' / '2kg' / '1 L' / '12 x 330ml' -> (amount in kg or litres, 'kg'|'l', label) or (None, None, '')."""
    q = str(quantity or "").lower().replace(",", ".")
    m = re.search(r"(?:(\d+)\s*[x×]\s*)?(\d+(?:\.\d+)?)\s*(kg|g|gr|grams?|mg|l|lt|ltr|litres?|liters?|ml|cl)\b", q)
    if not m:
        return None, None, ""
    count = int(m.group(1) or 1)
    n, unit = float(m.group(2)), m.group(3)
    if unit in ("kg",):
        amt, base = n, "kg"
    elif unit in ("g", "gr", "gram", "grams"):
        amt, base = n / 1000, "kg"
    elif unit == "mg":
        return None, None, ""
    elif unit == "ml":
        amt, base = n / 1000, "l"
    elif unit == "cl":
        amt, base = n / 100, "l"
    else:
        amt, base = n, "l"
    if amt <= 0 or amt > 50:
        return None, None, ""
    label = (f"{count} x " if count > 1 else "") + (f"{n:g}{'kg' if unit == 'kg' else 'g' if base == 'kg' else 'L' if unit not in ('ml', 'cl') else unit}")
    return amt * count, base, label


# Words in a product's NAME that place it when its category tags are missing or vague.
NAME_HINTS = (
    (("malt", "smalt", "0.0", "non-alcoholic", "alcohol free"), "malt-drinks"),
    (("whisky", "whiskey", "vodka", "gin", "rum", "brandy", "liqueur"), "spirits"),
    (("wine",), "wines"), (("beer", "lager", "stout", "cider", "tusker"), "beers"),
    (("energy drink",), "energy-drinks"), (("water",), "waters"), (("soda", "cola"), "sodas"),
    (("juice", "nectar", "syrup", "squash", "drink", "beverage"), "juices"),
    (("chocolate", "sweet", "candy", "gum", "toffee"), "chocolates"),
    (("biscuit", "cookie", "cracker", "cake"), "biscuits"), (("butter", "margarine", "blue band"), "butters"),
    (("cheese",), "cheeses"), (("coffee",), "coffees"), (("tea", "tea bags"), "teas"),
    (("yoghurt", "yogurt", "mala"), "yogurts"), (("milk",), "milks"), (("flour", "unga", "ugali"), "flours"), (("rice",), "rices"),
    (("sugar",), "sugars"), (("oil", "cooking fat"), "oils"),
    (("bread", "loaf"), "breads"), (("oats", "porridge", "cereal", "weetabix"), "cereals"),
    (("crisps", "chips", "nuts", "popcorn"), "snacks"),
    (("sauce", "ketchup", "mayonnaise"), "sauces"), (("jam", "honey", "peanut butter"), "jams"),
    (("salt", "spice", "masala", "royco", "seasoning", "tumeric", "turmeric"), "spices"),
    (("soap", "lotion", "shampoo", "toothpaste", "deodorant", "petroleum jelly", "body cream", "sanitary", "hair"), "@beauty"),
    (("detergent", "bleach", "cleaner", "tissue", "dishwash", "washing"), "@household"),
)


def rule_for(tags, source, name=""):
    if source == "Open Beauty Facts":
        return BEAUTY
    if source == "Open Products Facts":
        return HOUSEHOLD
    # Category tags as plain words ("en:non-alcoholic-beverages" -> "non-alcoholic-beverages");
    # a rule matches a whole tag or a tag ending in "-<rule>", never inside "non-alcoholic-…".
    tag_words = [str(t).split(":", 1)[-1] for t in (tags or []) if "non-alcoholic" not in str(t)]
    hinted = []
    low_name = str(name or "").lower()
    for words, tag in NAME_HINTS:
        if any(re.search(rf"\b{re.escape(w.strip())}s?\b", low_name) for w in words):
            if tag == "@beauty":
                return BEAUTY
            if tag == "@household":
                return HOUSEHOLD
            hinted = [tag]  # the name wins over vague tags
            break
    for words in (hinted, tag_words):  # the name's hint first, then the tags
        for frags, cat, rate, low, exp in RULES:
            if any(w == f or w.endswith("-" + f) for f in frags for w in words):
                return cat, rate, low, exp
    return DEFAULT_FOOD


def nice(v):
    return int(round(v / 5) * 5) if v >= 100 else int(round(v))


def clean_title(name, brand, label):
    name = re.sub(r"\s+", " ", str(name or "")).strip(" -'")
    brand = re.sub(r"[^\w &.-]", "", str(brand or "").split(",")[0]).strip()
    first = brand.split(" ")[0].lower() if brand else ""
    if brand and first not in name.lower():
        name = f"{brand} {name}"
    if label and label.lower().replace(" ", "") not in name.lower().replace(" ", ""):
        name = f"{name} {label}"
    return name[:90]


def build(limit):
    seen, products = set(), []
    for source, base in SOURCES:
        print(f"{source}…", file=sys.stderr)
        rows = fetch(base)
        print(f"  {len(rows)} tagged Kenya", file=sys.stderr)
        for r in rows:
            code = str(r.get("code") or "").strip()
            name = r.get("product_name_en") or r.get("product_name") or r.get("generic_name")
            image = r.get("image_front_url") or r.get("image_url")
            if not code.isdigit() or len(code) not in (8, 12, 13) or code in seen or not name or not image:
                continue
            amount, base_unit, label = size_of(r.get("quantity"))
            if amount is None:
                amount, base_unit, _ = size_of(name)  # "Mumias sugar 2kg"
            if re.search(r"\d{6,}", str(name)):
                continue  # a barcode for a name
            brand = str(r.get("brands") or "").strip()
            if not brand and not amount and len(str(name).split()) < 3:
                continue  # "Keren": too little to show as a product
            cat, rate, low, exp = rule_for(r.get("categories_tags"), source, name)
            retail = nice(max(low, rate * amount)) if amount else nice(low * 2)
            spec = {
                "title": clean_title(name, r.get("brands"), label),
                "brand": str(r.get("brands") or "").split(",")[0].strip()[:60] or None,
                "category": cat,
                "retail": retail,
                "retail_is_approximate": True,
                "carton": 24 if (amount or 0) <= 0.35 else 12 if (amount or 0) <= 1.2 else 6,
                "weight_kg": round((amount or 0.3) * (1.05 if base_unit == "l" else 1.0), 3),
                "bar_code": code,
                "made_in_kenya": code.startswith("616"),
                "image_url": image,
                "image_credit": f"Photo: {source} contributors, CC BY-SA",
                "source_url": f"{base}/product/{code}",
            }
            if exp:
                spec["expires_days"] = exp
            if cat == "ALCOHOLIC DRINKS" or cat == "BEVERAGES":
                if base_unit == "l" and amount:
                    spec["volume_ml"] = int(round(amount * 1000))
                if cat == "ALCOHOLIC DRINKS" and rate >= 2000 and spec.get("volume_ml", 0) >= 250:
                    spec["tots"] = max(1, spec["volume_ml"] // 25)  # 25 ml tots
                    spec["tot_price"] = nice(retail * 1.6 / spec["tots"])
            key = spec["title"].lower()
            if key in seen:
                continue  # the same product under another barcode: the loader matches by title
            seen.update((code, key))
            products.append(spec)
    # Kenyan-made first, local brands before supermarket own-brands; every category gets its
    # share (quotas), so non-food products are never crowded out by the long food list.
    def order(p):
        own_brand = "carrefour" in (p["brand"] or "").lower() or "carrefour" in p["title"].lower()
        return (not p["made_in_kenya"], own_brand, p["title"].lower())

    products.sort(key=order)
    quota = {"ALCOHOLIC DRINKS": 60, "BEVERAGES": 80, "PERSONAL CARE": 60, "HOUSEHOLD": 40}
    taken, out, carrefour = {}, [], 0
    for p in products:
        cat = p["category"]
        own_brand = "carrefour" in (p["brand"] or "").lower() or "carrefour" in p["title"].lower()
        if own_brand and carrefour >= 40:
            continue
        if cat in quota and taken.get(cat, 0) >= quota[cat]:
            continue
        taken[cat] = taken.get(cat, 0) + 1
        carrefour += own_brand
        out.append(p)
    out = out[:limit]
    out.sort(key=lambda p: (p["category"], p["title"].lower()))
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=400)
    ap.add_argument("--out", default="fixtures/demo_kenya_products.json")
    ap.add_argument("--cache", help="Keep the raw search results in this JSON file (re-runs read it)")
    a = ap.parse_args()
    import os

    if a.cache and os.path.exists(a.cache):
        CACHE.update(json.load(open(a.cache, encoding="utf-8")))
    products = build(a.limit)
    if a.cache:
        json.dump(CACHE, open(a.cache, "w", encoding="utf-8"))
    general = [p for p in products if p["category"] != "ALCOHOLIC DRINKS"]
    drinks = [p for p in products if p["category"] == "ALCOHOLIC DRINKS"]
    doc = {
        "_about": (
            "Real products sold in Kenya for DEMO businesses (load_demo_data). Built by "
            "scripts/build_kenya_products.py from Open Food Facts, Open Beauty Facts and Open Products Facts. "
            "Data: ODbL. Photos: CC BY-SA, the projects' contributors (credit kept per product). "
            "retail is an APPROXIMATE KES shelf price for demos."
        ),
        "built": date.today().isoformat(),
        "license": {"data": "ODbL 1.0", "images": "CC BY-SA (Open Food Facts family contributors)"},
        # Added to the matching chains of fixtures/demo_data.json by load_demo_data.
        "chains": {"general": general, "drinks": drinks},
    }
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, indent=1)
    kenyan = sum(1 for p in products if p["made_in_kenya"])
    print(f"Wrote {a.out}: {len(products)} products ({kenyan} made in Kenya; {len(drinks)} alcoholic drinks)", file=sys.stderr)


if __name__ == "__main__":
    main()
