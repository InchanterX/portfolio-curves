import pytest

from metabase_provision.config import load_settings

ENV = {
    "METABASE_URL": "http://metabase:3000",
    "MB_ADMIN_EMAIL": "admin@example.com",
    "MB_ADMIN_PASSWORD": "secret",
}


def test_required_variables_are_read():
    settings = load_settings(ENV)

    assert settings.metabase_url == "http://metabase:3000"
    assert settings.admin_email == "admin@example.com"
    assert settings.admin_password == "secret"


def test_defaults():
    settings = load_settings(ENV)

    assert settings.admin_first_name == "Admin"
    assert settings.site_name == "Portfolio curves"
    assert settings.database_name == "curves_db"
    assert settings.editors_group == "Editors"
    assert settings.editor_emails == ()


def test_editor_emails_are_parsed_and_trimmed():
    settings = load_settings(ENV | {"METABASE_EDITOR_EMAILS": " a@x.io ,b@x.io, ,"})

    assert settings.editor_emails == ("a@x.io", "b@x.io")


def test_homepage_id_is_optional_and_validated():
    assert load_settings(ENV).homepage_dashboard_id is None
    assert load_settings(ENV | {"METABASE_HOMEPAGE_DASHBOARD_ID": "12"}).homepage_dashboard_id == 12
    with pytest.raises(ValueError, match="positive integer"):
        load_settings(ENV | {"METABASE_HOMEPAGE_DASHBOARD_ID": "0"})


def test_missing_required_variables_are_reported():
    with pytest.raises(ValueError, match="MB_ADMIN_PASSWORD"):
        load_settings({"METABASE_URL": "http://metabase:3000",
                       "MB_ADMIN_EMAIL": "admin@example.com"})
