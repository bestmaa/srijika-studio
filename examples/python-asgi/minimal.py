from srijika_service import create_service
from srijika_service.asgi import Asgi

app = Asgi(create_service(), prefix="/shop")
