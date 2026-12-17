package operations

// GatewayFailure preserves the contract status without disclosing endpoint details.
func GatewayFailure(status int) error {
	switch status {
	case 400, 403, 502, 503, 504:
		return problem(status, "Gateway call failed.")
	default:
		return Internal()
	}
}
