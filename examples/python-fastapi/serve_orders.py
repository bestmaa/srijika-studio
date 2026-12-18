from pathlib import Path

from fastapi import FastAPI
from srijika_service import create_service
from starter import make_app


def build() -> FastAPI:
    return make_app(create_service(), Path(__file__).with_name("openapi.json"))
