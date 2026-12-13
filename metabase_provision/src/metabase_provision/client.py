import logging
import time

import httpx

from metabase_provision.domain import Database, Group, User

LOGGER = logging.getLogger("metabase_provision")


class MetabaseClient:
    """HTTP adapter for the Metabase REST API using session authentication."""

    def __init__(self, base_url: str, timeout: float = 10.0,
                 health_timeout: float = 180.0):
        self._http = httpx.Client(base_url=base_url.rstrip("/"), timeout=timeout)
        self._health_timeout = health_timeout

    def close(self) -> None:
        self._http.close()

    def wait_healthy(self) -> None:
        """Poll the health endpoint until Metabase is up or the budget runs out."""
        deadline = time.monotonic() + self._health_timeout
        while True:
            try:
                if self._http.get("/api/health").status_code == 200:
                    return
            except httpx.HTTPError:
                pass
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise TimeoutError("Metabase did not become healthy in time")
            time.sleep(min(2.0, remaining))

    def setup_token(self) -> str | None:
        properties = self._request("GET", "/api/session/properties").json()
        return properties.get("setup-token")

    def setup(self, token: str, email: str, password: str, first_name: str,
              last_name: str, site_name: str) -> None:
        response = self._request("POST", "/api/setup", json={
            "token": token,
            "user": {
                "email": email,
                "password": password,
                "first_name": first_name,
                "last_name": last_name,
            },
            "prefs": {"site_name": site_name},
        })
        self._use_session(response)

    def login(self, email: str, password: str) -> None:
        response = self._request(
            "POST", "/api/session", json={"username": email, "password": password})
        self._use_session(response)

    def groups(self) -> list[Group]:
        payload = self._request("GET", "/api/permissions/group").json()
        return [Group(id=group["id"], name=group["name"]) for group in payload]

    def create_group(self, name: str) -> Group:
        group = self._request(
            "POST", "/api/permissions/group", json={"name": name}).json()
        return Group(id=group["id"], name=group["name"])

    def group_members(self, group_id: int) -> list[User]:
        group = self._request("GET", f"/api/permissions/group/{group_id}").json()
        return [User(id=member["id"], email=member["email"])
                for member in group.get("members", [])]

    def databases(self) -> list[Database]:
        payload = self._request("GET", "/api/database").json()
        items = payload["data"] if isinstance(payload, dict) else payload
        return [Database(id=database["id"], name=database["name"])
                for database in items]

    def users(self) -> list[User]:
        payload = self._request("GET", "/api/user").json()
        items = payload["data"] if isinstance(payload, dict) else payload
        return [User(id=user["id"], email=user["email"]) for user in items]

    def invite_user(self, email: str) -> User:
        user = self._request("POST", "/api/user", json={"email": email}).json()
        return User(id=user["id"], email=user["email"])

    def add_to_group(self, group_id: int, user_id: int) -> None:
        self._request("POST", "/api/permissions/membership",
                      json={"group_id": group_id, "user_id": user_id})

    def set_data_permissions(self, group_id: int, database_id: int,
                             permissions: dict[str, str]) -> None:
        self._request("PUT", "/api/permissions/graph",
                      params={"force": "true", "skip_graph": "true"},
                      json={"groups": {str(group_id): {str(database_id): permissions}}})

    def set_collection_permissions(self, group_id: int, permission: str) -> None:
        self._request("PUT", "/api/collection/graph",
                      params={"force": "true", "skip_graph": "true"},
                      json={"groups": {str(group_id): {"root": permission}}})

    def set_homepage_dashboard(self, dashboard_id: int) -> None:
        dashboard = self._request("GET", f"/api/dashboard/{dashboard_id}").json()
        if dashboard.get("archived"):
            raise ValueError("The homepage dashboard is archived")
        self._request("PUT", "/api/setting", json={
            "custom-homepage": True,
            "custom-homepage-dashboard": dashboard_id,
            "landing-page": "",
        })

    def _use_session(self, response: httpx.Response) -> None:
        session_id = response.json().get("id") or response.cookies.get(
            "metabase.SESSION")
        if not session_id:
            raise RuntimeError("Metabase did not return a session")
        self._http.headers["X-Metabase-Session"] = session_id

    def _request(self, method: str, url: str, **kwargs) -> httpx.Response:
        response = self._http.request(method, url, **kwargs)
        if response.status_code >= 400:
            raise RuntimeError(
                f"Metabase API {method} {url} failed with status "
                f"{response.status_code}: {response.text[:500]}")
        return response
    
    def upsert_glossary(self, entries: dict[str, str]) -> None:
        current = {e["term"]: e for e in
                self._request("GET", "/api/glossary").json()["data"]}
        for term, definition in entries.items():
            body = {"term": term, "definition": definition}
            if term not in current:
                self._request("POST", "/api/glossary", json=body)
            elif current[term]["definition"] != definition:
                self._request("PUT", f"/api/glossary/{current[term]['id']}", json=body)