BEGIN;
INSERT INTO collectors VALUES ('C', 'A'), ('D', 'B');
INSERT INTO operations VALUES ('A', 'A1'), ('B', 'B1');
COMMIT;
