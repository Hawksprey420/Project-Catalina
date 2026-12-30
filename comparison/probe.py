"""Disposable SQLite comparison only. The caller supplies synthetic test identities."""
import sqlite3
from contextlib import closing
from pathlib import Path
from tempfile import gettempdir


def connect(path):
    db = sqlite3.connect(path.as_uri() + "?mode=rw", uri=True)
    db.execute("PRAGMA foreign_keys = ON")
    return db


def create(path):
    path.touch(exist_ok=False)
    return connect(path)


def seed(path):
    with closing(create(path)) as db:
        for name in ("001.sql", "seed.sql"):
            db.executescript(Path(__file__).with_name(name).read_text(encoding="utf8"))


def copy_database(source, target):
    with closing(connect(source)) as db, closing(create(target)) as dest:
        db.backup(dest)


def read(db, actor, org):
    return db.execute(
        """SELECT id FROM operations JOIN collectors USING (org)
           WHERE actor = ? AND org = ? ORDER BY id""", (actor, org)
    ).fetchall()


def record(db, actor, org, operation):
    with db:
        result = db.execute(
            """INSERT INTO operations SELECT org, ? FROM collectors
               WHERE actor = ? AND org = ?""", (operation, actor, org)
        )
        if not result.rowcount:
            raise PermissionError("Denied")


if __name__ == "__main__":
    root = Path.cwd().resolve()
    if root.parent != Path(gettempdir()).resolve() or not root.name.startswith("catalina-01a-"):
        raise SystemExit("Run via test_probe.py in a disposable directory")
    with closing(connect(root / "source")) as db:
        for (item,) in read(db, "C", "A"):
            print("Synthetic A", item)
