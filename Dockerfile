# syntax=docker/dockerfile:1
FROM node:22-slim AS frontend-build
WORKDIR /build/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

FROM python:3.11-slim AS runtime
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 PIP_NO_CACHE_DIR=1
WORKDIR /app
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/*
COPY requirements.txt ./
COPY backend/requirements.txt backend/requirements.txt
RUN python -m pip install --only-binary=:all: -r backend/requirements.txt \
    && groupadd --gid 10001 knowterra \
    && useradd --uid 10001 --gid 10001 --no-create-home --home-dir /app --shell /usr/sbin/nologin knowterra \
    && install -d -o knowterra -g knowterra /app/.data /etc/knowterra
COPY backend/knowterra/ backend/knowterra/
COPY --from=frontend-build /build/frontend/dist/ frontend/dist/
USER 10001:10001
EXPOSE 8765
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
    CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8765/api/status', timeout=4).close()"]
CMD ["python", "-m", "uvicorn", "knowterra.main:app", "--app-dir", "backend", "--host", "0.0.0.0", "--port", "8765", "--workers", "1", "--timeout-graceful-shutdown", "45"]
