"""Run the selected example on an ephemeral loopback port until stdin closes."""

import asyncio
from importlib import import_module
import socket
import sys

import uvicorn

sys.path[:0] = sys.argv[1:4]


async def serve() -> None:
    app = import_module(sys.argv[4]).app
    config = uvicorn.Config(app, log_level="error", access_log=False, lifespan="on")
    server = uvicorn.Server(config)
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
        listener.bind(("127.0.0.1", 0))
        task = asyncio.create_task(server.serve(sockets=[listener]))
        while not server.started:
            if task.done():
                await task
                raise RuntimeError("Host failed to start.")
            await asyncio.sleep(0.01)
        print(listener.getsockname()[1], flush=True)
        await asyncio.to_thread(sys.stdin.readline)
        server.should_exit = True
        await task


asyncio.run(serve())
