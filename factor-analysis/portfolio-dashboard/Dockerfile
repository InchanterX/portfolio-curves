FROM python:3.13-slim
WORKDIR /app
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1
ENV PATH="/app/.venv/bin:$PATH" UV_PYTHON_DOWNLOADS=never
COPY --from=ghcr.io/astral-sh/uv:0.9.7 /uv /usr/local/bin/uv
COPY pyproject.toml uv.lock ./
RUN uv sync --locked --extra postgres --no-dev --no-install-project --no-cache
COPY src ./src
COPY certs/russian-trusted.pem /app/certs/russian-trusted.pem
ENV MAI_CA_FILE=/app/certs/russian-trusted.pem
RUN uv sync --locked --extra postgres --no-dev --no-editable --no-cache
USER 10001:10001
CMD ["python", "-m", "factor_analysis.web_report"]
