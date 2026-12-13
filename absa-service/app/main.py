import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from app.config import Settings
from app.model import AbsaModel
from app.schemas import AnalyzeRequest, AnalyzeResponse

logger = logging.getLogger("absa")


def create_app(settings: Settings | None = None, engine=None):
    @asynccontextmanager
    async def lifespan(app):
        try:
            config = settings or Settings.from_env()
            app.state.config = config
            app.state.engine = engine if engine is not None else AbsaModel(config)
            if not app.state.engine.loaded:
                app.state.engine.load()
        except Exception:
            # Không log exception/request: thư viện có thể nhúng text hoặc credential vào lỗi.
            logger.error('{"event":"absa_startup_failed"}')
        yield

    app = FastAPI(title="Phân tích đánh giá khách sạn", lifespan=lifespan)

    @app.exception_handler(RequestValidationError)
    async def validation_error(_request: Request, _exception: RequestValidationError):
        return JSONResponse(
            status_code=422,
            content={
                "detail": "Cần từ 1 đến 32 văn bản; mỗi văn bản từ 1 đến 16.000 ký tự.",
            },
        )

    @app.get("/health")
    def health():
        config = getattr(app.state, "config", None)
        model = getattr(app.state, "engine", None)
        loaded = model is not None and model.loaded
        ready = loaded and config is not None and config.label_order is not None
        return JSONResponse(
            status_code=200 if ready else 503,
            content={
                "status": "ready"
                if ready
                else ("awaiting_label_confirmation" if loaded else "unavailable"),
                "model_loaded": loaded,
                "model_version": config.model_version if config else None,
                "labels_configured": config is not None and config.label_order is not None,
            },
        )

    @app.post("/v1/analyze", response_model=AnalyzeResponse)
    def analyze(payload: AnalyzeRequest):
        model = getattr(app.state, "engine", None)
        config = getattr(app.state, "config", None)
        if model is None or not model.loaded or config.label_order is None:
            return JSONResponse(
                status_code=503, content={"detail": "Model hoặc nhãn chưa sẵn sàng."}
            )
        try:
            return model.analyze(payload.texts)
        except Exception:
            logger.error('{"event":"absa_inference_failed"}')
            return JSONResponse(status_code=503, content={"detail": "Chưa thể phân tích đánh giá."})

    return app


app = create_app()
