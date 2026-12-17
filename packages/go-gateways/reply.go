package gateways

func (g *gateway) reply(raw []byte, id string) (map[string]any, error) {
	v, ok := decode(raw)
	if !ok || len(v) != 3 || !one(v["version"]) || v["id"] != id {
		return nil, badReply
	}
	output, _ := v["output"].(map[string]any)
	result, ok := g.output.validate(output)
	if !ok {
		return nil, badReply
	}
	return result, nil
}
