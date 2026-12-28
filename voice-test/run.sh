#!/usr/bin/env bash
# Runs every test on the rented machine, one model at a time. Results go to results/.
set -euo pipefail
cd "$(dirname "$0")"
SERVER=
trap '[ -z "$SERVER" ] || kill "$SERVER" 2>/dev/null || true' EXIT

python3 voicetest.py check || { echo "Fix the recordings first, or run  SKIP_CHECK=1 ./run.sh  to go on anyway."; [ "${SKIP_CHECK:-}" = 1 ]; }
.venv-stt/bin/python voicetest.py stt --engine conformer
.venv-stt/bin/python voicetest.py stt --engine whisper
.venv-tts/bin/python voicetest.py tts

llm() { # name, model file, text to start each reply with
  mkdir -p results
  llama.cpp/build/bin/llama-server -m "$2" -c 4096 -ngl 99 --jinja --host 127.0.0.1 --port 8080 >"results/server-$1.log" 2>&1 &
  SERVER=$!
  until curl -sf http://127.0.0.1:8080/health >/dev/null; do
    kill -0 "$SERVER" 2>/dev/null || { echo "$1 did not start. See results/server-$1.log"; exit 1; }
    sleep 2
  done
  python3 voicetest.py llm --name "$1" --prefill "$3"
  kill "$SERVER"; wait "$SERVER" 2>/dev/null || true
  SERVER=
}
llm gemma models/gemma/gemma-4-12b-it-qat-q4_0.gguf ""
# Sarvam writes its thinking out loud unless the reply starts with an empty thought.
llm sarvam models/sarvam/sarvam-30b-Q4_K_M.gguf-00001-of-00006.gguf "<think></think>"
python3 voicetest.py report
