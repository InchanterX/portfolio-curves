import argparse
import logging
import os
from datetime import date

import psycopg

from curves_collector.adapters.cbr_client import CbrClient
from curves_collector.adapters.postgres_repository import PostgresRepository
from curves_collector.adapters.stress_repository import StressRepository
from curves_collector.service import collect


def main():
    """Run the collector once and return a nonzero status on failure."""
    parser = argparse.ArgumentParser()
    parser.add_argument("--from-date", type=date.fromisoformat, help="Start date for collection or calculation-only")
    parser.add_argument("--to-date", type=date.fromisoformat, help="End date for collection or calculation-only")
    parser.add_argument("--calculate-only", action="store_true", help="Calculate stored curves without contacting CBR")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    try:
        dsn = os.environ["DATABASE_DSN"]
        with psycopg.connect(dsn, connect_timeout=10) as connection:
            repo = PostgresRepository(connection)
            if not repo.acquire_lock():
                logging.info('Another collector holds the lock; skipping')
                return 0
            if args.from_date and args.to_date and args.from_date > args.to_date:
                raise ValueError('Start date must not be later than end date')
            if not args.calculate_only:
                collect(CbrClient(), repo, args.from_date, args.to_date, acquire_lock=False)
            StressRepository(connection).process(
                args.from_date if args.calculate_only else None,
                args.to_date if args.calculate_only else None,
            )
    except Exception:
        logging.exception("Collector failed")
        return 1
    return 0
