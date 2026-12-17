package sqlite

const model = `{
 "items":{"id":{"type":"uuid","primary":true},"name":{"type":"text"},"stock":{"type":"integer"},
 "ready":{"type":"boolean"},"at":{"type":"timestamp"}},
 "memberships":{"department":{"type":"uuid"},"role":{"type":"uuid"}},
 "accounts":{"owner":{"type":"integer"},"active":{"type":"integer"}}
}`

const ddl = `CREATE TABLE srijika_migrations(id TEXT PRIMARY KEY,checksum TEXT NOT NULL) STRICT;
CREATE TABLE srijika_data_items(
 id TEXT PRIMARY KEY NOT NULL DEFAULT ('85c53935-8c8a-4010-9e20-fa65abf53486'),
 name TEXT NOT NULL UNIQUE,stock INTEGER CHECK(stock>=0),
 ready INTEGER CHECK(ready IN(0,1)),at TEXT
) STRICT;
CREATE TABLE srijika_data_lines(item TEXT REFERENCES srijika_data_items(id)) STRICT;
CREATE TABLE srijika_data_accounts(id TEXT,owner INTEGER,active INTEGER) STRICT;
CREATE TABLE srijika_data_memberships(account TEXT,role TEXT,department TEXT) STRICT;
CREATE TABLE srijika_data_departments(id TEXT,name TEXT) STRICT;
CREATE TABLE srijika_data_roles(id TEXT,name TEXT) STRICT;
CREATE TABLE srijika_data_permissions(role TEXT,code TEXT) STRICT;
`
