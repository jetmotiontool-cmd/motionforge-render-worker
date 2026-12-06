# MotionForge render worker — Dockerfile (alternative to render.yaml)
# Use this only if deploying as a Render Docker web service instead of the
# native Node service in render.yaml. Both are free-tier; the native Node
# service is the recommended path because Render's free tier already
# provides Node + the buildCommand installs ffmpeg.
FROM node:20-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg curl ca-certificates \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json ./
COPY server.js ./
COPY lib/ ./lib/
COPY scripts/ ./scripts/
COPY scripts/download-voices.sh ./scripts/
RUN chmod +x scripts/download-voices.sh && ./scripts/download-voices.sh
ENV NODE_ENV=production PIPER_BIN=./bin/piper VOICE_DIR=./voices
EXPOSE 3000
CMD ["node", "--max-old-space-size=256", "server.js"]
