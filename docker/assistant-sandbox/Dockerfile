# Semantic Sand Skill Agent sandbox image (optional).
# Build: docker build -t semantic-sand-sandbox:1 ./docker/assistant-sandbox
# Use:  set ASSISTANT_SANDBOX_IMAGE=semantic-sand-sandbox:1
FROM python:3.12-slim

RUN pip install --no-cache-dir \
    numpy==2.2.6 \
    scipy==1.15.3 \
    pandas==2.2.3 \
    matplotlib==3.10.3 \
    seaborn==0.13.2 \
    python-docx==1.2.0 \
    python-pptx==1.0.2

WORKDIR /work
# Default still runs with --network=none unless the Skill declares permissions.network.
