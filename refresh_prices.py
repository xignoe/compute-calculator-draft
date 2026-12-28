# /// script
# requires-python = ">=3.11"
# dependencies = ["gpuhunt==0.1.40"]
# ///
"""Refresh prices.js, the only file on the page that goes stale quickly.

    uv run refresh_prices.py

(or: pip install gpuhunt==0.1.40 && python refresh_prices.py)

It takes about a minute and needs no API keys. It pulls:
  * hourly offers from gpuhunt (https://github.com/dstackai/gpuhunt)
  * fixed-term prices from GetDeploying (https://getdeploying.com/dataset, CC BY 4.0)

After editing data.js or any other file by hand, run it with --stamp.

If anything essential fails, it stops and leaves the old prices.js alone.
Hardware costs and the list of free programs are checked by hand: see data.js.
"""

import csv
import hashlib
import io
import json
import logging
import re
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

from gpuhunt import QueryFilter
from gpuhunt._internal.catalog import OFFLINE_PROVIDERS, Catalog
from gpuhunt.providers.daytona import DaytonaProvider
from gpuhunt.providers.lium import LiumProvider
from gpuhunt.providers.vastai import VastAIProvider

OUT = Path(__file__).with_name("prices.js")
DATASET_URL = "https://getdeploying.com/dataset/gpu-prices/{}.csv"
PAGE_URL = "https://getdeploying.com/gpus/{}"  # names the providers

# page id: (gpuhunt name, memory in GB, GetDeploying slug)
GPUS = {
    "RTX4090": ("RTX4090", 24, "nvidia-rtx-4090"),
    "RTX5090": ("RTX5090", 32, "nvidia-rtx-5090"),
    "A6000": ("A6000", 48, "nvidia-a6000"),
    "L40S": ("L40S", 48, "nvidia-l40s"),
    "A100": ("A100", 80, "nvidia-a100"),
    "RTXPRO6000": ("RTXPRO6000", 96, "nvidia-rtx-pro-6000"),
    "H100": ("H100", 80, "nvidia-h100"),
    "H200": ("H200", 141, "nvidia-h200"),
    "B200": ("B200", 180, "nvidia-b200"),
    "B300": ("B300", 270, "nvidia-b300"),
}
NAMES = [name for name, _, _ in GPUS.values()]
MAX_PER_MACHINE = 8

# Offers that need a booking or a preview invitation are not "rent by the hour".
SKIP_FLAGS = {"gcp-dws-calendar-mode", "gcp-g4-preview"}

# Vast.ai's cheapest listings are often hosts it has not verified, or machines
# about to be withdrawn. Keep verified hosts listed for at least another week.
VAST_FILTERS = {"verified": {"eq": True}, "duration": {"gte": 7 * 24 * 3600}}


def cloud_offers():
    """Clouds whose price lists gpuhunt publishes daily. No keys needed."""
    catalog = Catalog(auto_reload=False)
    catalog.load()
    missing = [p for p in OFFLINE_PROVIDERS if p not in catalog.catalog]
    items = catalog.query(provider=OFFLINE_PROVIDERS, gpu_name=NAMES, min_gpu_count=1)
    return items, missing


def live_offers():
    """Providers with a public feed that works without a key."""

    def vast(job):
        name, count = job
        # Price each host with 100 GB of disk, not with its whole drive.
        query = QueryFilter(gpu_name=[name], min_gpu_count=count, max_gpu_count=count, min_disk_size=100)
        return VastAIProvider(order=[("dph_total", "asc")], extra_filters=VAST_FILTERS).get(query)

    def all_vast():
        jobs = [(name, count) for name in NAMES for count in (1, 2, 4, 8)]
        with ThreadPoolExecutor(4) as pool:
            return [offer for offers in pool.map(vast, jobs) for offer in offers]

    feeds = {
        "vastai": all_vast,
        "lium": lambda: LiumProvider().get(),
        "daytona": lambda: DaytonaProvider().get(QueryFilter(min_gpu_count=1)),
    }
    items, missing = [], []
    for name, fetch in feeds.items():
        try:
            items += fetch()
        except Exception as error:  # one feed being down should not stop the rest
            print(f"  warning: {name} failed ({error!r}); leaving it out")
            missing.append(name)
    return items, missing


def cheapest(items):
    """Keep each provider's cheapest machine per GPU, size, and spot/on-demand."""
    ids = {(name, memory): gpu for gpu, (name, memory, _) in GPUS.items()}
    best = {}
    for item in items:
        gpu = ids.get((item.gpu_name, item.gpu_memory))
        if not gpu or not 1 <= item.gpu_count <= MAX_PER_MACHINE or item.price <= 0:
            continue
        if SKIP_FLAGS & set(item.flags):
            continue
        key = (gpu, item.provider, item.gpu_count, bool(item.spot))
        if key not in best or item.price < best[key].price:
            best[key] = item
    offers = {gpu: [] for gpu in GPUS}
    for (gpu, provider, count, spot), item in best.items():
        offers[gpu].append(
            {"by": provider, "gpus": count, "hourly": round(item.price, 4), "spot": spot, "where": item.location}
        )
    for rows in offers.values():
        rows.sort(key=lambda o: (o["gpus"], o["hourly"]))
    return offers


def getdeploying(slug):
    """Latest week from GetDeploying: fixed-term prices by term in months, and the
    typical hourly price, which is the median of every provider's own median."""
    request = urllib.request.Request(DATASET_URL.format(slug), headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(request, timeout=30) as response:
        rows = list(csv.DictReader(io.StringIO(response.read().decode("utf-8"))))
    latest = max(row["date"] for row in rows)
    terms = {
        row["reservation_months"]: {
            "low": float(row["min_price"]),
            "median": float(row["median_price"]),
            "providers": int(row["provider_count"]),
            "listings": int(row["offering_count"]),
        }
        for row in rows
        if row["date"] == latest and row["billing_type"] == "RESERVATION" and row["reservation_months"]
    }
    market = {"page": PAGE_URL.format(slug)}
    for row in rows:
        kind = {"ON_DEMAND": "demand", "SPOT": "spot"}.get(row["billing_type"])
        if kind and row["date"] == latest:
            market[kind] = {"price": float(row["provider_median_price"]), "providers": int(row["provider_count"])}
    return {"leases": {"week": latest, "terms": terms}, "market": market}


def write(data):
    rows = json.dumps(data, separators=(",", ":"))
    for key in ('{"by"', '"leases"', '"market"'):
        rows = rows.replace(key, "\n" + key)
    OUT.write_text(f"// Written by refresh_prices.py. Do not edit by hand.\nwindow.PRICES = {rows};\n")
    stamp()


def stamp():
    """Tag each file index.html loads with a code that changes when the file does,
    so a browser never mixes an old saved copy with a new one."""
    page = OUT.with_name("index.html")
    def tag(m):
        code = hashlib.sha256(page.with_name(m[2]).read_bytes()).hexdigest()[:8]
        return f'{m[1]}="{m[2]}?v={code}"'
    page.write_text(re.sub(r'(src|href)="([\w-]+\.(?:js|css))(?:\?v=\w+)?"', tag, page.read_text()))


def main():
    logging.getLogger("gpuhunt").setLevel(logging.CRITICAL)
    print("Fetching hourly offers...")
    with ThreadPoolExecutor(3) as pool:
        clouds, live = pool.submit(cloud_offers), pool.submit(live_offers)
        print("Fetching GetDeploying's prices...")
        wider = dict(zip(GPUS, pool.map(getdeploying, [slug for _, _, slug in GPUS.values()])))
        (cloud_items, cloud_missing), (live_items, live_missing) = clouds.result(), live.result()

    offers = cheapest(cloud_items + live_items)
    empty = [gpu for gpu in GPUS if not offers[gpu]]
    if empty:
        sys.exit(f"No offers found for {', '.join(empty)}. prices.js was not changed.")

    data = {
        "checked": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
        "missing": cloud_missing + live_missing,
        "gpus": {gpu: {"offers": offers[gpu], **wider[gpu]} for gpu in GPUS},
    }
    write(data)

    print(f"\nWrote {OUT.name}: {sum(map(len, offers.values()))} offers, checked {data['checked']}")
    for gpu in GPUS:
        year = wider[gpu]["leases"]["terms"].get("12")
        term = f"12-month ${year['low']:.2f} to ${year['median']:.2f}" if year else "no 12-month price"
        print(f"  {gpu:<11} {len({o['by'] for o in offers[gpu]})} providers, {term}")


if __name__ == "__main__":
    # "--stamp" is for after you edit data.js or another file by hand: no prices are fetched.
    stamp() if "--stamp" in sys.argv else main()
