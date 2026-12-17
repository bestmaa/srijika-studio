package main

import (
	"bytes"
	"encoding/json"
)

func adminMount(data []byte) (string, error) {
	d := json.NewDecoder(bytes.NewReader(data))
	if start, _ := d.Token(); !json.Valid(data) || start != json.Delim('{') {
		return "", invalidDist
	}
	fields := make(map[string]json.RawMessage)
	for d.More() {
		token, _ := d.Token()
		key, ok := token.(string)
		var value json.RawMessage
		if !ok || fields[key] != nil || d.Decode(&value) != nil {
			return "", invalidDist
		}
		fields[key] = value
	}
	var mount, brand string
	if len(fields) != 3 || string(fields["version"]) != "1" ||
		json.Unmarshal(fields["mount"], &mount) != nil || json.Unmarshal(fields["brand"], &brand) != nil ||
		!validMount(mount) || !validBrand.MatchString(brand) || !nonBlank.MatchString(brand) {
		return "", invalidDist
	}
	return mount, nil
}
