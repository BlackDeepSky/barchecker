from .auth import router as auth_router
from .barchecker import router as barchecker_router

# На клиентском домене нет ни логистики, ни склада: только вход и API продукта.
routers = [
    (auth_router, "/api/auth", "auth"),
    (barchecker_router, "/api/bc", "barchecker"),
]
