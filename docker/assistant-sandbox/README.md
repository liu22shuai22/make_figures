# Skill Agent sandbox image

Optional Docker image for academic / science Skills.

```bash
docker build -t semantic-sand-sandbox:1 ./docker/assistant-sandbox
```

Then set:

```bash
set ASSISTANT_SANDBOX_IMAGE=semantic-sand-sandbox:1
```

Includes NumPy, SciPy, pandas, matplotlib, seaborn, `python-docx`, `python-pptx`.
Default Skill runs still use `--network=none` unless the package sets `permissions.network`.
