#!/bin/sh
# Download the Piper binary + the Clean 100 voice model at build time.
# Run on Render (buildCommand) and locally. Idempotent: skips files already present.
# Sources (free, no key, no account):
#   Piper 1.2.0 linux x86_64: https://github.com/rhasspy/piper/releases
#     NOTE: the release tag is 2023.11.14-2 (the v1.2.0 tag path 404s);
#     the binary inside reports version 1.2.0 (verified 2026-11-28).
#   Voice model: Clean 100 by Bryce Beattie —
#     https://sfo3.digitaloceanspaces.com/bkmdls/clean100.onnx
#     (CC BY 4.0, 245 speakers, no further restriction — see lib/voices.js)
#   LibriTTS-R model (en_US-libritts_r-medium, OPTIONAL pool, ~75 MB):
#     https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/libritts_r/medium/en_US-libritts_r-medium.onnx
#     Restored 2026-11-28 at mith's request — opt-in only, copyright
#     responsibility is the user's (see lib/voices.js). Downloaded at build
#     time so it is available if an optional voice is selected; never used
#     unless a libritts-* voiceId is chosen.
set -eu
cd "$(dirname "$0")/.."

PIPER_VERSION="${PIPER_VERSION:-1.2.0}"
PIPER_TAG="${PIPER_TAG:-2023.11.14-2}"
BIN_DIR="bin"
VOICE_DIR="voices"
mkdir -p "$BIN_DIR" "$VOICE_DIR"

if [ ! -x "$BIN_DIR/piper" ]; then
  echo "Downloading Piper ${PIPER_VERSION} (release ${PIPER_TAG})..."
  curl -L -o /tmp/piper.tar.gz \
    "https://github.com/rhasspy/piper/releases/download/${PIPER_TAG}/piper_linux_x86_64.tar.gz"
  tar -xzf /tmp/piper.tar.gz -C /tmp
  # The tarball contains piper/piper plus its shared libs and espeak-ng-data.
  # The binary alone does NOT run — copy the .so files and data too, so
  # bin/ is self-contained (no LD_LIBRARY_PATH needed at runtime).
  cp /tmp/piper/piper "$BIN_DIR/piper"
  cp /tmp/piper/lib*.so* "$BIN_DIR/" 2>/dev/null || true
  cp /tmp/piper/libtashkeel_model.ort "$BIN_DIR/" 2>/dev/null || true
  cp -r /tmp/piper/espeak-ng-data "$BIN_DIR/" 2>/dev/null || true
  chmod +x "$BIN_DIR/piper"
  rm -f /tmp/piper.tar.gz
  echo "Piper installed to $BIN_DIR/piper"
else
  echo "Piper already present, skipping."
fi

MODEL="en_US-clean100-medium"
if [ ! -f "$VOICE_DIR/$MODEL.onnx" ]; then
  echo "Downloading voice model $MODEL (~74 MB)..."
  curl -L -o "$VOICE_DIR/$MODEL.onnx" \
    "https://sfo3.digitaloceanspaces.com/bkmdls/clean100.onnx"
  curl -L -o "$VOICE_DIR/$MODEL.onnx.json" \
    "https://sfo3.digitaloceanspaces.com/bkmdls/clean100.onnx.json"
  echo "Voice model installed to $VOICE_DIR/"
else
  echo "Voice model already present, skipping."
fi

OPTIONAL_MODEL="en_US-libritts_r-medium"
if [ ! -f "$VOICE_DIR/$OPTIONAL_MODEL.onnx" ]; then
  echo "Downloading OPTIONAL voice model $OPTIONAL_MODEL (~75 MB)..."
  curl -L -o "$VOICE_DIR/$OPTIONAL_MODEL.onnx" \
    "https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/libritts_r/medium/en_US-libritts_r-medium.onnx"
  curl -L -o "$VOICE_DIR/$OPTIONAL_MODEL.onnx.json" \
    "https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/libritts_r/medium/en_US-libritts_r-medium.onnx.json"
  echo "Optional voice model installed to $VOICE_DIR/"
else
  echo "Optional voice model already present, skipping."
fi

# FFmpeg: Render's native Node build has no root for apt-get, so use a
# static build when no system ffmpeg is present. (johnvansickle.com static
# builds, GPL; the Dockerfile path installs ffmpeg via apt instead.)
if command -v ffmpeg >/dev/null 2>&1; then
  echo "System ffmpeg found: $(command -v ffmpeg)"
elif [ ! -x "$BIN_DIR/ffmpeg" ]; then
  echo "No system ffmpeg — downloading static build..."
  curl -L -o /tmp/ffmpeg.tar.xz \
    "https://johnvansickle.com/ffmpeg/releases/ffmpeg-release-amd64-static.tar.xz"
  tar -xf /tmp/ffmpeg.tar.xz -C /tmp
  cp /tmp/ffmpeg-*-amd64-static/ffmpeg "$BIN_DIR/ffmpeg"
  chmod +x "$BIN_DIR/ffmpeg"
  rm -f /tmp/ffmpeg.tar.xz
  echo "Static ffmpeg installed to $BIN_DIR/ffmpeg"
else
  echo "Static ffmpeg already present, skipping."
fi

echo "Done. Verify with: ./bin/piper --help && ls -lh voices/ bin/"
