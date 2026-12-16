package main

import "net/http"

func (a *api) createOrder(w http.ResponseWriter, r *http.Request) {
	data, ok := body(w, r)
	if !ok {
		return
	}
	values := a.validate(data)
	if values == nil {
		fail(w, 400, "Invalid input.")
		return
	}
	id, err := newID()
	if err != nil {
		fail(w, 500, "Internal error.")
		return
	}
	values["id"] = id
	if !a.store.insert(r.Context(), id, values) {
		if r.Context().Err() == nil {
			fail(w, 409, "Conflict.")
		}
		return
	}
	respond(w, a.create.Success, row{"data": values})
}
