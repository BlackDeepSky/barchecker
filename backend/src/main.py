import logging
import os
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from .config import FRONTEND_DIST
from .db import close_pool, get_db, init_db
from .routes import routers

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def _frontend_dir() -> str:
    path = FRONTEND_DIST or os.path.join(REPO_ROOT, "frontend", "dist")
    if not os.path.isabs(path):
        path = os.path.join(REPO_ROOT, path)
    return path


@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info("BarChecker starting up")
    init_db()
    yield
    logger.info("BarChecker shutting down")
    close_pool()


app = FastAPI(title="BarChecker API", lifespan=lifespan)

# В продакшене фронтенд и API на одном домене. CORS нужен только для `npm run dev`.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

for router, prefix, _tag in routers:
    app.include_router(router, prefix=prefix)


@app.get("/health")
def health():
    with get_db() as conn:
        conn.execute("SELECT 1").fetchone()
    return {"status": "healthy"}


frontend_dist = _frontend_dir()
if os.path.isdir(frontend_dist):
    app.mount("/", StaticFiles(directory=frontend_dist, html=True), name="frontend")
    logger.info("Serving frontend from %s", frontend_dist)
else:
    logger.warning("Frontend dist not found at %s", frontend_dist)
