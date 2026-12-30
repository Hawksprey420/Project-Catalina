BEGIN;
CREATE TABLE collectors (
    actor TEXT PRIMARY KEY,
    org TEXT NOT NULL UNIQUE
) STRICT;

CREATE TABLE operations (
    org TEXT REFERENCES collectors(org),
    id TEXT,
    PRIMARY KEY (org, id)
) STRICT;
COMMIT;
