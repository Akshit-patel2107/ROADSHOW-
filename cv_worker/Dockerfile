# ROADSHOW 2.0 — Python YOLOv8 + ByteTrack Computer Vision Microservice
FROM python:3.10-slim

WORKDIR /app

# System libraries required by OpenCV, Ultralytics, and FFmpeg video encoding
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    libgl1 \
    libglib2.0-0 \
    libgomp1 \
  && rm -rf /var/lib/apt/lists/*

COPY requirements.txt ./
RUN pip install --no-cache-dir --upgrade pip \
  && pip install --no-cache-dir -r requirements.txt

COPY *.py ./

ENV CV_WORKER_HOST=0.0.0.0
ENV YOLO_CONFIG_DIR=/app/.ultralytics
ENV CV_JOBS_DIR=/app/jobs_data
RUN mkdir -p /app/.ultralytics /app/jobs_data \
  && python -c "from ultralytics import YOLO; YOLO('yolov8n.pt')"

EXPOSE 8000

CMD ["sh", "-c", "uvicorn main:app --host 0.0.0.0 --port ${PORT:-8000}"]
