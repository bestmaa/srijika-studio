package operations

import "encoding/json"

func convert(value, out any) bool {
	data, err := json.Marshal(value)
	return err == nil && json.Unmarshal(data, out) == nil
}
