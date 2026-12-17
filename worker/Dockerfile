FROM python:3.12-slim
ARG WITH_RASTER=false
WORKDIR /app
COPY requirements.txt requirements-raster.txt ./
RUN pip install --no-cache-dir -r requirements.txt && if [ "$WITH_RASTER" = "true" ]; then pip install --no-cache-dir -r requirements-raster.txt; fi
COPY chacra_worker chacra_worker
RUN useradd -m worker
USER worker
CMD ["python", "-m", "chacra_worker.main"]
