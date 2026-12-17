package main

import (
	"encoding/json"
	"os"
	"srijika.local/service/model"
	"strconv"
)

func request() (model.Request, error) {
	grams, err := strconv.ParseInt(os.Getenv("GRAMS"), 10, 32)
	if err != nil {
		return model.Request{}, err
	}
	body, err := json.Marshal(map[string]int64{"grams": grams})
	return model.Request{Method: "POST", Path: "/api/orders/" + os.Getenv("ORDER_ID") + "/quote", Body: body}, err
}

func respond(reply model.Reply) error { return json.NewEncoder(os.Stdout).Encode(reply) }
