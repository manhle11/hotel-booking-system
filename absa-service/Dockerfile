FROM python:3.11-slim AS builder
WORKDIR /service
ARG MODEL_REVISION=91153b139fdd48e90a097c8b083d9e64a6a25a3d
ENV PIP_DISABLE_PIP_VERSION_CHECK=1 PATH=/opt/venv/bin:$PATH
RUN python -m venv /opt/venv
COPY requirements.txt ./
# PyTorch CPU, tránh kéo CUDA vào container có budget 2 GB RAM.
RUN pip install --no-cache-dir torch==2.9.1 --index-url https://download.pytorch.org/whl/cpu \
    && pip install --no-cache-dir -r requirements.txt
COPY app ./app
COPY scripts ./scripts
COPY model-lock.json ./
RUN MODEL_REVISION=${MODEL_REVISION} python -m scripts.download_model --destination /model

FROM python:3.11-slim AS runtime
WORKDIR /service
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PATH=/opt/venv/bin:$PATH \
    HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1 HF_HOME=/tmp/huggingface \
    MODEL_DIR=/model ABSA_CPU_THREADS=2 ABSA_INFERENCE_BATCH_SIZE=8 \
    ABSA_THRESHOLD=0.5 OMP_NUM_THREADS=2 TOKENIZERS_PARALLELISM=false
# MODEL_REVISION phải được cung cấp khi chạy và khớp lock; không có nhãn mặc định.
COPY --from=builder /opt/venv /opt/venv
COPY --from=builder /model /model
COPY app ./app
COPY model-lock.json ./
RUN useradd --uid 10001 --create-home absa
USER 10001
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=90s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=4)"
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1", "--no-access-log", "--limit-concurrency", "8"]
