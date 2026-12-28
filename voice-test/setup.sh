#!/usr/bin/env bash
# Run once on the rented machine: Ubuntu 22.04 or 24.04, NVIDIA card with 48 GB, about 100 GB of free disk.
# Downloads about 40 GB of models. Safe to run again if it stops part way.
set -euo pipefail
cd "$(dirname "$0")"

nvidia-smi >/dev/null || { echo "No NVIDIA card found."; exit 1; }
command -v nvcc >/dev/null || { echo "The CUDA toolkit is missing. Choose a machine image that includes CUDA."; exit 1; }
sudo apt-get update -qq
sudo apt-get install -y -qq ffmpeg git cmake build-essential python3-venv curl
ffmpeg -hide_banner -encoders 2>/dev/null | grep libgsm >/dev/null || { echo "This ffmpeg cannot make phone-quality copies (no libgsm)."; exit 1; }

[ -x .venv-tools/bin/uv ] || { python3 -m venv .venv-tools && .venv-tools/bin/pip install -q uv "huggingface_hub>=1.0"; }
UV=.venv-tools/bin/uv
HF=.venv-tools/bin/hf
$HF auth whoami >/dev/null 2>&1 || { echo "Sign in to Hugging Face first:  $PWD/$HF auth login"; exit 1; }

CU128=https://download.pytorch.org/whl/cu128
# onnxruntime 1.20.1 is the version the IndicConformer card asks for. Newer ones have refused to load it.
$UV venv -q --allow-existing -p 3.11 .venv-stt
$UV pip install -q -p .venv-stt torch==2.8.0 torchaudio==2.8.0 --index-url $CU128
$UV pip install -q -p .venv-stt transformers==5.6.2 accelerate onnxruntime==1.20.1 soundfile numpy
$UV venv -q --allow-existing -p 3.11 .venv-tts
$UV pip install -q -p .venv-tts torch==2.8.0 torchaudio==2.8.0 --index-url $CU128
$UV pip install -q -p .venv-tts "maya3 @ git+https://github.com/MayaResearch/maya2-native"

[ -d llama.cpp ] || git clone -q --depth 1 --branch v1.2.0 https://github.com/ggml-org/llama.cpp
cmake -S llama.cpp -B llama.cpp/build -DGGML_CUDA=ON -DCMAKE_BUILD_TYPE=Release >/dev/null
cmake --build llama.cpp/build --target llama-server -j "$(nproc)" >/dev/null

$HF download ai4bharat/indic-conformer-600m-multilingual --revision 2a77d305038dfc502fd9464e7d028b90381976cb >/dev/null
$HF download openai/whisper-large-v3-turbo >/dev/null
$HF download maya-research/maya2-native >/dev/null
$HF download google/gemma-4-12B-it-qat-q4_0-gguf gemma-4-12b-it-qat-q4_0.gguf --local-dir models/gemma >/dev/null
$HF download sarvamai/sarvam-30b-gguf --local-dir models/sarvam >/dev/null
echo "Setup finished. Next: ./run.sh"
