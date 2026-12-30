"""Synthetic 01A rehearsal. Run directly with Python."""
import sqlite3
import subprocess
import sys
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Barrier
from time import perf_counter

import probe


class Rehearsal(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory(prefix="catalina-01a-")
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name).resolve()

    def test_refuse_existing_targets(self):
        probe.seed(self.root / "original")
        for name in ("source", "backup", "restore"):
            path = self.root / name
            path.write_bytes(b"keep")
            with self.assertRaises(FileExistsError):
                if name == "source":
                    probe.seed(path)
                else:
                    probe.copy_database(self.root / "original", path)
            self.assertEqual(path.read_bytes(), b"keep")

    def test_recovery(self):
        source, backup, restore = (self.root / n for n in ("source", "backup", "restore"))
        start = perf_counter()
        probe.seed(source)
        self.elapsed("migration + seed", start)
        self.start_app(source, "cold")
        self.check_scope(source)
        ready = Barrier(2, timeout=5)

        def compete():
            with closing(probe.connect(source)) as db:
                ready.wait()
                try:
                    probe.record(db, "C", "A", "race")
                except sqlite3.IntegrityError as error:
                    return error.sqlite_errorname
                return "committed"

        start = perf_counter()
        with ThreadPoolExecutor(2) as pool:
            results = [pool.submit(compete) for _ in range(2)]
            outcomes = [f.result() for f in results]
        self.elapsed(str(outcomes), start)
        self.assertCountEqual(outcomes, ["committed", "SQLITE_CONSTRAINT_PRIMARYKEY"])
        self.start_app(source, "restart")
        self.check_rows(source)
        for src, dst in ((source, backup), (backup, restore)):
            start = perf_counter()
            probe.copy_database(src, dst)
            self.elapsed(dst.name, start)
        self.check_scope(restore, recovered=True)
        with closing(probe.connect(restore)) as db:
            with self.assertRaises(sqlite3.IntegrityError):
                probe.record(db, "C", "A", "race")
        self.check_rows(restore)

    def start_app(self, path, label):
        start = perf_counter()
        output = subprocess.check_output(
            [sys.executable, probe.__file__], cwd=path.parent, text=True, timeout=10
        )
        self.elapsed(label, start)
        expected = ["Synthetic A A1"]
        if label == "restart":
            expected.append("Synthetic A race")
        self.assertEqual(output.splitlines(), expected)

    def check_scope(self, path, recovered=False):
        with closing(probe.connect(path)) as db:
            for actor, own, other in (("C", "A", "B"), ("D", "B", "A")):
                expected = [(own + "1",)]
                if recovered and own == "A":
                    expected.append(("race",))
                self.assertEqual(probe.read(db, actor, own), expected)
                self.assertEqual(probe.read(db, actor, other), [])
                with self.assertRaises(PermissionError):
                    probe.record(db, actor, other, "foreign")
            self.assertEqual(probe.read(db, "unknown", "A"), [])

    def check_rows(self, path):
        with closing(probe.connect(path)) as db:
            rows = db.execute("SELECT org, id FROM operations ORDER BY org, id").fetchall()
            print(path.name, rows)
            self.assertEqual(rows, [("A", "A1"), ("A", "race"), ("B", "B1")])

    @staticmethod
    def elapsed(label, start):
        print(label, round((perf_counter() - start) * 1000, 2), "ms")


if __name__ == "__main__":
    unittest.main()
