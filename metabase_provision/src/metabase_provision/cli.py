import logging

from metabase_provision.client import MetabaseClient
from metabase_provision.config import load_settings
from metabase_provision.service import provision


def main() -> int:
    """Provision Metabase access model once and return a nonzero status on failure."""
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    try:
        settings = load_settings()
        client = MetabaseClient(settings.metabase_url)
        try:
            provision(client, settings)
        finally:
            client.close()
    except Exception:
        logging.exception("Metabase provisioning failed")
        return 1
    logging.info("Metabase provisioning completed")
    return 0
