package client_test

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"

	sdk "example.org/srijika/client"
)

const record = "11111111-2222-3333-4444-555555555555"

func serve(t *testing.T) *httptest.Server {
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		path := "/north/api/orders"
		switch r.Method + " " + r.URL.Path {
		case "GET " + path:
			if r.URL.Query().Get("filter.note") != "A&B + Å" || r.URL.Query().Get("sort") != "-note" || r.URL.Query().Get("limit") != "2" {
				t.Error("query", r.URL)
			}
			io.WriteString(w, `{"data":[{"note":"ok","type":false}],"page":{"limit":2,"offset":0,"hasMore":false}}`)
		case "GET " + path + "/" + record:
			w.WriteHeader(403)
			io.WriteString(w, `{"error":"denied"}`)
		case "POST " + path:
			if string(body) != `{"note":"go","count":0}` || r.Header.Get("Content-Type") != "application/json" {
				t.Error("create", string(body))
			}
			w.WriteHeader(201)
			io.WriteString(w, `{"data":{"count":0}}`)
		case "PATCH " + path + "/" + record:
			if string(body) != `{"count":null}` {
				t.Error("patch", string(body))
			}
			io.WriteString(w, `{"data":{"count":null}}`)
		case "POST " + path + "/" + record + "/mark-ready":
			if string(body) != `{"sent":true}` {
				t.Error("action", string(body))
			}
			io.WriteString(w, `{"data":{"type":true}}`)
		case "DELETE " + path + "/" + record:
			w.WriteHeader(204)
		default:
			t.Error("unexpected request", r.Method, r.URL)
			w.WriteHeader(404)
		}
	}))
}

func TestOrders(t *testing.T) {
	server := serve(t)
	defer server.Close()
	client, err := sdk.New(server.URL+"/north/", server.Client())
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	page, err := client.OrdersList(ctx, sdk.OrdersListQuery{Limit: sdk.Ptr(int64(2)), FilterNote: sdk.Ptr("A&B + Å"), Sort: "-note"})
	if err != nil || page.Page.Limit != 2 || *page.Data[0].Note != "ok" || *page.Data[0].Type {
		t.Fatal(page, err)
	}
	_, err = client.OrdersRead(ctx, record)
	var problem *sdk.APIError
	if !errors.As(err, &problem) || problem.Status != 403 || problem.Message != "denied" {
		t.Fatal(err)
	}
	row, err := client.OrdersCreate(ctx, sdk.OrdersCreateInput{Note: "go", Count: sdk.Set(int32(0))})
	if err != nil || *row.Count != 0 {
		t.Fatal(row, err)
	}
	row, err = client.OrdersUpdate(ctx, record, sdk.OrdersUpdateInput{Count: sdk.Null[int32]()})
	if err != nil || row.Count != nil {
		t.Fatal(row, err)
	}
	row, err = client.OrdersMarkReady(ctx, record, sdk.OrdersMarkReadyInput{Sent: true})
	if err != nil || !*row.Type {
		t.Fatal(row, err)
	}
	if err = client.OrdersDelete(ctx, record); err != nil {
		t.Fatal(err)
	}
	if _, err = client.OrdersUpdate(ctx, record, sdk.OrdersUpdateInput{}); err == nil {
		t.Error("empty patch")
	}
	if _, err = client.OrdersList(ctx, sdk.OrdersListQuery{Sort: "secret"}); err == nil {
		t.Error("invalid sort")
	}
	if _, err = client.OrdersRead(ctx, "../"); err == nil {
		t.Error("invalid identifier")
	}
}

func TestSuccessfulResponseValidation(t *testing.T) {
	fixture, err := os.ReadFile("responses.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []struct {
		Name, Operation, Body string
		Valid                 bool
	}
	if err := json.Unmarshal(fixture, &cases); err != nil {
		t.Fatal(err)
	}
	for _, test := range cases {
		t.Run(test.Name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				io.WriteString(w, test.Body)
			}))
			defer server.Close()
			client, err := sdk.New(server.URL, server.Client())
			if err != nil {
				t.Fatal(err)
			}
			if test.Operation == "list" {
				_, err = client.OrdersList(context.Background(), sdk.OrdersListQuery{})
			} else {
				_, err = client.OrdersRead(context.Background(), record)
			}
			if (err == nil) != test.Valid {
				t.Fatalf("valid = %v, received %v", test.Valid, err)
			}
		})
	}
}
