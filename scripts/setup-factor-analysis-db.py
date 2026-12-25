"""Prepare the dev reader and its strict SealedSecret. Run from a terminal."""
import argparse
import getpass
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from urllib.parse import quote

ROOT = Path(__file__).resolve().parents[1]
OVERLAY = ROOT / "kustomization/metabase/overlays/dev"
NAMESPACE = "curves-metabase-dev"
SECRET = "factor-analysis-db"
ROLE = "factor_analysis_reader"
DB = ["kubectl", "-n", "curves-postgres-dev", "exec", "-i", "postgres-0", "--", "sh", "-ec"]
ADMIN = 'exec psql -X -qAt -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d curves_db'
CHECK = """
SELECT current_database() = 'curves_db'
 AND current_user = 'factor_analysis_reader'
 AND NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls)
 AND NOT EXISTS (SELECT 1 FROM pg_auth_members WHERE member = pg_roles.oid)
 AND NOT has_schema_privilege(current_user, 'mart', 'CREATE')
 AND NOT has_table_privilege(current_user, 'mart.v_irrbb_curve', 'INSERT,UPDATE,DELETE,TRUNCATE')
 FROM pg_roles WHERE rolname = current_user;
SELECT count(*) FROM (SELECT * FROM mart.v_irrbb_curve LIMIT 1) AS sample;
"""


def run(command, data=""):
    result = subprocess.run(command, input=data.encode(), capture_output=True)
    if result.returncode:
        # Never print output from processes that handle the password or DSN.
        raise SystemExit(f"Ошибка {command[0]} ({result.returncode}). Проверьте доступ и состояние роли.")
    return result.stdout.decode()


def verify(password):
    sql = """IFS= read -r PGPASSWORD
export PGPASSWORD
exec psql -X -qAt -v ON_ERROR_STOP=1 -h postgres.curves-postgres-dev.svc.cluster.local -U factor_analysis_reader -d curves_db"""
    result = run(DB + [sql], password + "\n" + CHECK).splitlines()
    if result != ["t", "1"]:
        raise SystemExit("Проверьте права роли и наличие строк в mart.v_irrbb_curve.")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("environment", choices=["dev"])
    parser.add_argument("--kubeseal", default=shutil.which("kubeseal") or
                        str(Path(tempfile.gettempdir()) / "fa-kubeseal-0.41.2/kubeseal.exe"))
    args = parser.parse_args()
    if not sys.stdin.isatty():
        raise SystemExit("Запустите скрипт в интерактивном терминале.")
    if not shutil.which(args.kubeseal):
        raise SystemExit("Установите kubeseal или укажите путь через --kubeseal.")
    seal = [args.kubeseal, "--controller-name", "sealed-secrets-controller",
            "--controller-namespace", "infrastructure-dev"]
    manifest = OVERLAY / "kustomization.yaml"
    target = OVERLAY / (SECRET + ".yaml")
    original = manifest.read_text("utf8")
    if target.exists() or target.name in original or original.count("resources:\n") != 1:
        raise SystemExit("Проверьте существующий манифест или запись в kustomization.yaml.")
    print("Контекст", run(["kubectl", "config", "current-context"]).strip())
    print("База curves_db, роль", ROLE, "секрет", NAMESPACE + "/" + SECRET)
    run(["kubectl", "get", "namespace", NAMESPACE])
    if run(["kubectl", "-n", NAMESPACE, "get", "secret", SECRET,
            "--ignore-not-found", "-o", "name"]).strip():
        raise SystemExit("Secret уже существует в кластере.")
    run(seal + ["--validate"], (OVERLAY / "curves-api-key.yaml").read_text("utf8"))
    exists = run(DB + [ADMIN], "SELECT 1 FROM pg_roles WHERE rolname = 'factor_analysis_reader';").strip()
    if exists:
        print("Роль существует. Используется её текущий пароль.")
    password = getpass.getpass("Пароль PostgreSQL: ")
    if not password or any(c in password for c in "\r\n\x00") or len(password.encode()) > 512:
        raise SystemExit("Недопустимый пароль.")
    if password != getpass.getpass("Повторите пароль: "):
        raise SystemExit("Пароли различаются.")
    dsn = f"postgresql://{ROLE}:{quote(password, safe='')}@postgres.curves-postgres-dev.svc.cluster.local:5432/curves_db"
    source = {"apiVersion": "v1", "kind": "Secret", "type": "Opaque",
              "metadata": {"name": SECRET, "namespace": NAMESPACE}, "stringData": {"DATABASE_DSN": dsn}}
    encrypted = run(seal + ["--scope", "strict", "--format", "yaml"], json.dumps(source))
    run(seal + ["--validate"], encrypted)
    if not exists:
        run(DB + [ADMIN], f"""BEGIN;
CREATE ROLE factor_analysis_reader LOGIN NOINHERIT;
\\password factor_analysis_reader
{password}
{password}
GRANT CONNECT ON DATABASE curves_db TO factor_analysis_reader;
GRANT USAGE ON SCHEMA mart TO factor_analysis_reader;
GRANT SELECT ON mart.v_irrbb_curve TO factor_analysis_reader;
COMMIT;
""")
    verify(password)
    updated = original.replace("resources:\n", "resources:\n- factor-analysis-db.yaml\n")
    with tempfile.TemporaryDirectory() as temp:
        tree = Path(temp) / "metabase"
        shutil.copytree(OVERLAY.parents[1], tree)
        dev = tree / "overlays/dev"
        (dev / target.name).write_text(encrypted, "utf8")
        (dev / manifest.name).write_text(updated, "utf8")
        run(["kubectl", "kustomize", str(dev)])
    with target.open("x", encoding="utf8") as file:
        file.write(encrypted)
    manifest.write_text(updated, "utf8")
    print("Проверены подключение и чтение кривых. Готовы", target, "и", manifest)


if __name__ == "__main__":
    main()
