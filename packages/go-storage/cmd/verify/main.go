package main

import (
	"bufio"
	"encoding/json"
	"os"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func main() {
	if len(os.Args) == 2 && os.Args[1] == "--expect-denied" {
		denyStartup()
		return
	}
	db := open()
	input := bufio.NewScanner(os.Stdin)
	output := json.NewEncoder(os.Stdout)
	for input.Scan() {
		step(db, input)
		data, err := read(db, "SELECT * FROM srijika_data.orders ORDER BY id")
		require(err == nil && output.Encode(data) == nil)
	}
	require(input.Err() == nil)
	db.Close()
	_, err := read(db, "SELECT 1")
	require(err == storage.ErrClosed)
}
