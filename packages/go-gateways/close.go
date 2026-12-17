package gateways

// Close cancels active requests and waits for child processes to exit.
func (c *Client) Close() {
	c.mu.Lock()
	c.closed = true
	for _, cancel := range c.active {
		cancel()
	}
	c.mu.Unlock()
	c.calls.Wait()
}
