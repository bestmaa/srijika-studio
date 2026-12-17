package sqlite

import (
	"bytes"
	"encoding/json"
)

func driver(root string) string {
	data, err := read(root, "srijika.database.json", 4096)
	var config map[string]json.RawMessage
	if err != nil || json.Unmarshal(data, &config) != nil || !bytes.Equal(config["version"], []byte("1")) {
		return ""
	}
	var name string
	if json.Unmarshal(config["driver"], &name) != nil {
		return ""
	}
	return name
}
