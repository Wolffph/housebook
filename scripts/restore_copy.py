#!/usr/bin/env python3
"""Copies all entries from a restored table back into the app table.

Emergency procedure (see docs/operations.md, Backups):
  1. Restore a backup or point in time into a NEW table, e.g. haushaltsbuch-restore
  2. python3 scripts/restore_copy.py --from haushaltsbuch-restore --to haushaltsbuch
  3. Check, then delete the restore table

Existing entries with the same key are overwritten. Entries that only exist in the app table (e.g. transactions
after the backup) are kept; with --replace they are deleted first, so that the table matches the backup exactly.
"""

import argparse
import sys

import boto3


def scan(table):
    kwargs = {}
    while True:
        res = table.scan(**kwargs)
        yield from res.get("Items", [])
        if "LastEvaluatedKey" not in res:
            return
        kwargs["ExclusiveStartKey"] = res["LastEvaluatedKey"]


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--from", dest="src", required=True, help="restored table")
    ap.add_argument("--to", dest="dst", required=True, help="app table")
    ap.add_argument("--replace", action="store_true", help="empty the target first")
    ap.add_argument("--region", default="eu-central-1")
    ap.add_argument("--yes", action="store_true", help="without asking")
    args = ap.parse_args()

    db = boto3.resource("dynamodb", region_name=args.region)
    src, dst = db.Table(args.src), db.Table(args.dst)
    items = list(scan(src))
    print(f"{len(items)} entries in {args.src}")
    if (
        not args.yes
        and input(f"Copy to {args.dst}{' and delete everything there first' if args.replace else ''}? [yes/no] ")
        != "yes"
    ):
        sys.exit("Cancelled.")
    if args.replace:
        with dst.batch_writer() as bw:
            for it in scan(dst):
                bw.delete_item(Key={"pk": it["pk"], "sk": it["sk"]})
    with dst.batch_writer() as bw:
        for it in items:
            bw.put_item(Item=it)
    print("Done. Open the app and check the data, then delete the restore table.")


if __name__ == "__main__":
    main()
