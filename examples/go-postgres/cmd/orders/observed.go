package main

import "net/http"

type observed struct {
	http.ResponseWriter
	status int
}

// Preserve ResponseController support for socket deadlines.
func (o *observed) Unwrap() http.ResponseWriter { return o.ResponseWriter }
func (o *observed) WriteHeader(status int) {
	if status >= 200 && o.status == 0 {
		o.status = status
	}
	o.ResponseWriter.WriteHeader(status)
}
func (o *observed) Write(data []byte) (int, error) {
	if o.status == 0 {
		o.status = http.StatusOK
	}
	return o.ResponseWriter.Write(data)
}
func (o *observed) code() int {
	if o.status == 0 {
		return http.StatusOK
	}
	return o.status
}
