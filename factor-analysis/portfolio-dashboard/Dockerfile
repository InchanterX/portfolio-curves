FROM python:3.13-slim
WORKDIR /app
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1
COPY pyproject.toml ./
COPY src ./src
RUN python -m pip install --no-cache-dir '.[postgres]'
USER 10001:10001
CMD ["python", "-m", "factor_analysis.web_report"]
