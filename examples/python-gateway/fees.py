from http.server import BaseHTTPRequestHandler, HTTPServer
import json


class Fees(BaseHTTPRequestHandler):
    def do_POST(self) -> None:
        length = int(self.headers.get("Content-Length", "0"))
        if self.path != "/fees" or not 1 <= length <= 65536:
            self.send_error(400)
            return
        request = json.loads(self.rfile.read(length))
        if request["version"] != 1 or request["gateway"] != "fees":
            self.send_error(400)
            return
        fee = request["input"]["gross"] // 100
        result = {"version": 1, "id": request["id"], "output": {"fee": fee}}
        data = json.dumps(result).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


if __name__ == "__main__":
    with HTTPServer(("127.0.0.1", 8091), Fees) as service:
        service.serve_forever()
