from dataclasses import dataclass

ALL_USERS_GROUP = "All Users"
ROOT_COLLECTION = "root"

# Viewers see data through saved questions and dashboards but cannot open
# the query builder or the native SQL editor.
VIEWER_DATA_PERMISSIONS = {"view-data": "unrestricted", "create-queries": "no"}
EDITOR_DATA_PERMISSIONS = {
    "view-data": "unrestricted",
    "create-queries": "query-builder-and-native",
}

VIEWER_COLLECTION_PERMISSION = "read"
EDITOR_COLLECTION_PERMISSION = "write"


@dataclass(frozen=True)
class Group:
    id: int
    name: str


@dataclass(frozen=True)
class Database:
    id: int
    name: str


@dataclass(frozen=True)
class User:
    id: int
    email: str
