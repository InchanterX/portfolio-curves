import logging

from metabase_provision.config import Settings
from metabase_provision.domain import (
    ALL_USERS_GROUP,
    EDITOR_COLLECTION_PERMISSION,
    EDITOR_DATA_PERMISSIONS,
    VIEWER_COLLECTION_PERMISSION,
    VIEWER_DATA_PERMISSIONS,
    Group,
)
from metabase_provision.ports import MetabaseApi

LOGGER = logging.getLogger("metabase_provision")


def provision(api: MetabaseApi, settings: Settings) -> None:
    """Converge Metabase to the desired access model; safe to run repeatedly."""
    api.wait_healthy()
    _authenticate(api, settings)
    all_users = _find_group(api, ALL_USERS_GROUP)
    editors = _ensure_group(api, settings.editors_group)
    _apply_permissions(api, settings, all_users, editors)
    _assign_editors(api, settings, editors)
    _ensure_group(api, "Trash access")
    if settings.homepage_dashboard_id is not None:
        api.set_homepage_dashboard(settings.homepage_dashboard_id)


def _authenticate(api: MetabaseApi, settings: Settings) -> None:
    token = api.setup_token()
    if token is None:
        api.login(settings.admin_email, settings.admin_password)
        return
    LOGGER.info("Running initial Metabase setup")
    api.setup(token, settings.admin_email, settings.admin_password,
              settings.admin_first_name, settings.admin_last_name,
              settings.site_name)


def _find_group(api: MetabaseApi, name: str) -> Group:
    for group in api.groups():
        if group.name == name:
            return group
    raise LookupError(f"Built-in permissions group {name} not found")


def _ensure_group(api: MetabaseApi, name: str) -> Group:
    for group in api.groups():
        if group.name == name:
            return group
    LOGGER.info("Creating permissions group %s", name)
    return api.create_group(name)


def _apply_permissions(api: MetabaseApi, settings: Settings, all_users: Group,
                       editors: Group) -> None:
    database = next((db for db in api.databases()
                     if db.name == settings.database_name), None)
    if database is None:
        LOGGER.warning(
            "Database connection %s not found; skipping data permissions",
            settings.database_name)
    else:
        api.set_data_permissions(
            all_users.id, database.id, VIEWER_DATA_PERMISSIONS)
        api.set_data_permissions(
            editors.id, database.id, EDITOR_DATA_PERMISSIONS)
    api.set_collection_permissions(all_users.id, VIEWER_COLLECTION_PERMISSION)
    api.set_collection_permissions(editors.id, EDITOR_COLLECTION_PERMISSION)


def _assign_editors(api: MetabaseApi, settings: Settings,
                    editors: Group) -> None:
    if not settings.editor_emails:
        return
    users = {user.email.lower(): user for user in api.users()}
    members = {user.id for user in api.group_members(editors.id)}
    for email in settings.editor_emails:
        user = users.get(email.lower())
        if user is None:
            LOGGER.info("Inviting %s", email)
            user = api.invite_user(email)
        if user.id not in members:
            api.add_to_group(editors.id, user.id)
