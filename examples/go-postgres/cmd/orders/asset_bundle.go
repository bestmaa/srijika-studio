package main

import "bytes"

func panelFiles(dir string) (map[string][]byte, error) {
	html, err := readAsset(dir, "index.html")
	if err != nil {
		return nil, invalidDist
	}
	files := map[string][]byte{"index.html": html}
	names := []string{"admin.js", "admin.json", "admin.css"}
	if bytes.Contains(html, []byte(`data-panels="split"`)) {
		names = append(names, "graph.js", "team.js")
	}
	for _, name := range names {
		data, err := readAsset(dir, name)
		if err != nil {
			return nil, invalidDist
		}
		files[name] = data
	}
	return files, nil
}
