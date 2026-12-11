from metabase_provision.config import Settings
from metabase_provision.domain import (
    ALL_USERS_GROUP,
    EDITOR_COLLECTION_PERMISSION,
    EDITOR_DATA_PERMISSIONS,
    VIEWER_COLLECTION_PERMISSION,
    VIEWER_DATA_PERMISSIONS,
    Database,
    Group,
    User,
)
from metabase_provision.service import provision

ALL_USERS = Group(id=1, name=ALL_USERS_GROUP)
ADMINS = Group(id=2, name="Administrators")
CURVES_DB = Database(id=7, name="Curves DEV")
SAMPLE_DB = Database(id=1, name="Sample Database")


class FakeMetabase:
    def __init__(self, setup_token=None, groups=(), databases=(), users=()):
        self._setup_token = setup_token
        self._groups = {group.name: group for group in groups}
        self._databases = list(databases)
        self._users = {user.email: user for user in users}
        self._next_id = 100
        self.memberships = set()
        self.add_calls = []
        self.data_permissions = {}
        self.collection_permissions = {}
        self.setup_calls = []
        self.login_calls = []
        self.invited = []
        self.homepage_dashboard = None
        self.glossary = {}

    def wait_healthy(self):
        pass

    def setup_token(self):
        return self._setup_token

    def setup(self, token, email, password, first_name, last_name, site_name):
        self.setup_calls.append((token, email, site_name))
        self._setup_token = None

    def login(self, email, password):
        self.login_calls.append((email, password))

    def groups(self):
        return list(self._groups.values())

    def create_group(self, name):
        group = Group(id=self._new_id(), name=name)
        self._groups[name] = group
        return group

    def group_members(self, group_id):
        return [user for user in self._users.values()
                if (group_id, user.id) in self.memberships]

    def databases(self):
        return list(self._databases)

    def users(self):
        return list(self._users.values())

    def invite_user(self, email):
        user = User(id=self._new_id(), email=email)
        self._users[email] = user
        self.invited.append(email)
        return user

    def add_to_group(self, group_id, user_id):
        self.add_calls.append((group_id, user_id))
        self.memberships.add((group_id, user_id))

    def set_data_permissions(self, group_id, database_id, permissions):
        self.data_permissions[(group_id, database_id)] = dict(permissions)

    def set_collection_permissions(self, group_id, permission):
        self.collection_permissions[group_id] = permission

    def set_homepage_dashboard(self, dashboard_id):
        self.homepage_dashboard = dashboard_id
      
    def upsert_glossary(self, entries):
        self.glossary.update(entries)

    def _new_id(self):
        self._next_id += 1
        return self._next_id


def make_settings(**overrides):
    values = {
        "metabase_url": "http://metabase:3000",
        "admin_email": "admin@example.com",
        "admin_password": "secret",
    }
    return Settings(**(values | overrides))


def test_first_run_sets_up_admin_and_roles():
    api = FakeMetabase(setup_token="token", groups=[ALL_USERS, ADMINS],
                       databases=[CURVES_DB])

    provision(api, make_settings())

    assert api.setup_calls == [("token", "admin@example.com", "Portfolio curves")]
    assert api.login_calls == []
    editors = next(group for group in api.groups() if group.name == "Editors")
    assert editors.name == "Editors"
    assert api.data_permissions[(ALL_USERS.id, CURVES_DB.id)] == VIEWER_DATA_PERMISSIONS
    assert api.data_permissions[(editors.id, CURVES_DB.id)] == EDITOR_DATA_PERMISSIONS
    assert api.collection_permissions[ALL_USERS.id] == VIEWER_COLLECTION_PERMISSION
    assert api.collection_permissions[editors.id] == EDITOR_COLLECTION_PERMISSION


def test_existing_install_logs_in_instead_of_setup():
    api = FakeMetabase(setup_token=None, groups=[ALL_USERS, ADMINS],
                       databases=[CURVES_DB])

    provision(api, make_settings())

    assert api.setup_calls == []
    assert api.login_calls == [("admin@example.com", "secret")]


def test_existing_editors_group_is_reused():
    editors = Group(id=5, name="Editors")
    api = FakeMetabase(groups=[ALL_USERS, ADMINS, editors], databases=[CURVES_DB])

    provision(api, make_settings())

    assert len(api.groups()) == 4
    assert api.collection_permissions[editors.id] == EDITOR_COLLECTION_PERMISSION


def test_every_database_gets_reader_and_editor_permissions():
    api = FakeMetabase(groups=[ALL_USERS, ADMINS],
                       databases=[SAMPLE_DB, CURVES_DB])

    provision(api, make_settings())

    editors = next(group for group in api.groups() if group.name == "Editors")
    for database in (SAMPLE_DB, CURVES_DB):
        assert api.data_permissions[(ALL_USERS.id, database.id)] == VIEWER_DATA_PERMISSIONS
        assert api.data_permissions[(editors.id, database.id)] == EDITOR_DATA_PERMISSIONS


def test_editor_emails_are_invited_and_assigned():
    existing = User(id=42, email="editor@example.com")
    api = FakeMetabase(groups=[ALL_USERS, ADMINS], databases=[CURVES_DB],
                       users=[existing])

    provision(api, make_settings(
        editor_emails=("editor@example.com", "new@example.com")))

    assert api.invited == ["new@example.com"]
    editors = next(group for group in api.groups() if group.name == "Editors")
    assert (editors.id, existing.id) in api.memberships
    invited = api.users()[-1]
    assert (editors.id, invited.id) in api.memberships


def test_existing_group_members_are_not_readded():
    existing = User(id=42, email="editor@example.com")
    editors = Group(id=5, name="Editors")
    api = FakeMetabase(groups=[ALL_USERS, ADMINS, editors], databases=[CURVES_DB],
                       users=[existing])
    api.memberships.add((editors.id, existing.id))

    provision(api, make_settings(editor_emails=("editor@example.com",)))

    assert api.add_calls == []


def test_second_run_converges_to_the_same_state():
    api = FakeMetabase(setup_token="token", groups=[ALL_USERS, ADMINS],
                       databases=[CURVES_DB])
    settings = make_settings(editor_emails=("editor@example.com",))

    provision(api, settings)
    first_state = (dict(api.data_permissions), dict(api.collection_permissions),
                   set(api.memberships))
    provision(api, settings)

    assert (api.data_permissions, api.collection_permissions,
            api.memberships) == first_state
    assert [group.name for group in api.groups()].count("Editors") == 1
    assert [group.name for group in api.groups()].count("Trash access") == 1


def test_configured_homepage_and_trash_group():
    api = FakeMetabase(groups=[ALL_USERS, ADMINS], databases=[CURVES_DB])
    provision(api, make_settings(homepage_dashboard_id=123))
    assert api.homepage_dashboard == 123
    trash_group = next(group for group in api.groups() if group.name == "Trash access")
    assert api.group_members(trash_group.id) == []
