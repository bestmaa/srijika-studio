package operations

type verb struct {
	method, suffix string
	status         int
}

var crud = map[string]verb{
	"list": {"GET", "", 200}, "create": {"POST", "", 201}, "read": {"GET", "/:id", 200},
	"delete": {"DELETE", "/:id", 204}, "update": {"PATCH", "/:id", 200},
}
