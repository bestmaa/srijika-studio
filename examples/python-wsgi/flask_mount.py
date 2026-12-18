"""Mount managed operations alongside an existing Flask application."""
from collections.abc import Generator
from contextlib import contextmanager
from wsgiref.types import WSGIApplication

from flask import Flask
from werkzeug.middleware.dispatcher import DispatcherMiddleware

from srijika_service.adapter import Managed
from srijika_service.wsgi import wsgi


@contextmanager
def mounted(existing: Flask, service: Managed) -> Generator[WSGIApplication, None, None]:
    with wsgi(service) as api:
        yield DispatcherMiddleware(existing.wsgi_app, {"/desk": api})
