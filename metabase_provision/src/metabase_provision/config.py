import os
from collections.abc import Mapping
from dataclasses import dataclass

REQUIRED_VARIABLES = ("METABASE_URL", "MB_ADMIN_EMAIL", "MB_ADMIN_PASSWORD")


@dataclass(frozen=True)
class Settings:
    metabase_url: str
    admin_email: str
    admin_password: str
    admin_first_name: str = "Admin"
    admin_last_name: str = ""
    site_name: str = "Portfolio curves"
    database_name: str = "curves_db"
    editors_group: str = "Editors"
    editor_emails: tuple[str, ...] = ()
    homepage_dashboard_id: int | None = None


def load_settings(env: Mapping[str, str] | None = None) -> Settings:
    """Read provision settings from the environment, failing on missing required values."""
    env = os.environ if env is None else env
    missing = [name for name in REQUIRED_VARIABLES if not env.get(name)]
    if missing:
        raise ValueError(
            f"Missing required environment variables: {', '.join(missing)}")
    editor_emails = tuple(
        email.strip()
        for email in env.get("METABASE_EDITOR_EMAILS", "").split(",")
        if email.strip()
    )
    homepage_id = env.get("METABASE_HOMEPAGE_DASHBOARD_ID", "").strip()
    if homepage_id and (not homepage_id.isdecimal() or int(homepage_id) <= 0):
        raise ValueError("METABASE_HOMEPAGE_DASHBOARD_ID must be a positive integer")
    return Settings(
        metabase_url=env["METABASE_URL"],
        admin_email=env["MB_ADMIN_EMAIL"],
        admin_password=env["MB_ADMIN_PASSWORD"],
        admin_first_name=env.get("MB_ADMIN_FIRST_NAME", "Admin"),
        admin_last_name=env.get("MB_ADMIN_LAST_NAME", ""),
        site_name=env.get("METABASE_SITE_NAME", "Portfolio curves"),
        database_name=env.get("METABASE_DATABASE_NAME", "curves_db"),
        editors_group=env.get("METABASE_EDITORS_GROUP", "Editors"),
        editor_emails=editor_emails,
        homepage_dashboard_id=int(homepage_id) if homepage_id else None,
    )
