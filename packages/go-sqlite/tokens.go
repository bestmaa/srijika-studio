package sqlite

import "regexp"

var leading = regexp.MustCompile(`(?i)^(?:SELECT|INSERT|UPDATE|DELETE|WITH)\s`)

// Match whole string literals and identifiers before changing dialect-specific tokens.
var tokens = regexp.MustCompile(`(?i)` +
	`'(?:''|[^'])*'|` +
	`(?:"srijika_data"|srijika_data)\.(?:"[a-z][a-z0-9_]*"|[a-z][a-z0-9_]*)|` +
	`(?:"srijika_meta"|srijika_meta)\.(?:"migrations"|migrations)|` +
	`"(?:""|[^"])*"|` +
	`\b(?:owner|active)\s*=\s*1\s+AS\s+(?:owner|active)\b|` +
	`\bFOR\s+UPDATE$|\b(?:ASC|DESC)\b|` +
	`\bgen_random_uuid\(\)|\bjsonb_array_elements_text\b|::(?:text|jsonb)\b|` +
	`\$[1-9][0-9]*|--|/\*|['";:$?@\x60\[\]]`)

const moduleLock = "SELECT pg_advisory_xact_lock(hashtext('srijika.backend.modules'))"
const localUUID = `lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||
 '-'||substr('89ab',(random() & 3)+1,1)||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6)))`
