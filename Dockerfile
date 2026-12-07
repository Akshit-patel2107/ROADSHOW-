# ROADSHOW 2.0 — Express API + SQLite + Vite Production Frontend
FROM node:24-slim

WORKDIR /app

# Install ffmpeg/ffprobe for video metadata inspection, thumbnailing, and keyframe extraction
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    ca-certificates \
  && rm -rf /var/lib/apt/lists/*

# Install Node dependencies (includes tsx for TypeScript server execution)
COPY package.json package-lock.json ./
RUN npm ci

# Copy application source and configuration
COPY index.html tsconfig.json vite.config.ts server.ts ./
COPY firebase-applet-config.json firebase-blueprint.json firebase.json firestore.rules storage.rules ./
COPY src ./src

# Build Vite client bundle into dist/
RUN npm run build

# Persistent SQLite & uploaded video directory (mount a Railway/Render volume here)
ENV NODE_ENV=production
ENV PORT=3000
ENV STORAGE_MODE=local
ENV DATABASE_MODE=sqlite
ENV PROCESSING_MODE=local
ENV AUTH_MODE=hybrid
ENV ROADSHADOW_DATA_DIR=/data

RUN mkdir -p /data
EXPOSE 3000

CMD ["npm", "start"]
