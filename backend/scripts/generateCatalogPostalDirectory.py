"""Derive the checkout postal index from the Department of Posts CSV."""

import argparse
import csv
import hashlib
import json
import re
from collections import defaultdict
from pathlib import Path


def load_delivery_offices(source):
    offices = defaultdict(lambda: defaultdict(set))
    with source.open(encoding="utf-8-sig", newline="") as handle:
        reader = csv.DictReader(handle)
        required = {"pincode", "statename", "district", "delivery"}
        if not required.issubset(reader.fieldnames or []):
            raise ValueError("Expected the Department of Posts directory columns.")
        for row in reader:
            pin = row["pincode"].strip()
            state = row["statename"].strip()
            if row["delivery"].strip() != "Delivery" or not re.fullmatch(r"[1-9][0-9]{5}", pin):
                continue
            if state in {"", "NA"}:
                continue
            district = " ".join(row["district"].split()).title()
            offices[pin][state.title()].add(district)
    return offices


def build_index(offices):
    states = defaultdict(list)
    districts = {}
    for pin, state_offices in sorted(offices.items()):
        if len(state_offices) == 1:
            states[next(iter(state_offices))].append(int(pin))
            continue
        district_states = defaultdict(set)
        for state, names in state_offices.items():
            for name in names - {"", "Na"}:
                district_states[name].add(state)
        districts[pin] = {
            name: next(iter(matches))
            for name, matches in sorted(district_states.items())
            if len(matches) == 1
        }
    return dict(sorted(states.items())), districts


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("--retrieved", required=True, help="Source retrieval date (YYYY-MM-DD).")
    args = parser.parse_args()
    states, districts = build_index(load_delivery_offices(args.source))
    if len(states) != 36 or sum(map(len, states.values())) < 19000:
        raise ValueError("The export does not cover the expected states, territories and delivery PINs.")
    attribution = {
        "provider": "Department of Posts, Ministry of Communications",
        "title": "All India Pincode Directory till last month",
        "publicationYear": 2020,
        "repository": "Open Government Data Platform India",
        "url": "https://www.data.gov.in/resource/all-india-pincode-directory-till-last-month",
        "license": "Government Open Data License - India",
        "licenseUrl": "https://www.meity.gov.in/static/uploads/2024/02/Gazette_Notification_OpenDataLicense_13.02.2017.pdf",
        "retrieved": args.retrieved,
        "sourceSha256": hashlib.sha256(args.source.read_bytes()).hexdigest(),
    }
    destination = Path(__file__).resolve().parents[1] / "data" / "catalog-postal-directory.json"
    destination.parent.mkdir(exist_ok=True)
    with destination.open("w", encoding="utf-8", newline="\n") as handle:
        handle.write("{\n  \"source\": " + json.dumps(attribution) + ",\n  \"states\": {\n")
        handle.write(",\n".join(f"    {json.dumps(state)}: {json.dumps(pins)}" for state, pins in states.items()))
        handle.write("\n  },\n  \"districts\": {\n")
        handle.write(",\n".join(f"    {json.dumps(pin)}: {json.dumps(options)}" for pin, options in districts.items()))
        handle.write("\n  }\n}\n")
    print(f"Generated {sum(map(len, states.values()))} single-state PINs and {len(districts)} multi-state PINs.")


if __name__ == "__main__":
    main()
