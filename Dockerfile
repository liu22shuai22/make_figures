FROM python:3.12-slim-bookworm
WORKDIR /app
COPY deploy/install-fonts.sh /tmp/install-fonts.sh
RUN bash /tmp/install-fonts.sh && rm -rf /var/lib/apt/lists/*
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY . .
RUN python deploy/prepare-font.py
# Same concrete default font for every deployment of this image.
ENV FONT_PATH=/usr/share/fonts/opentype/noto/NotoSerifCJKsc-Regular.otf
EXPOSE 8000
CMD ["python", "start_backend.py", "--no-reload", "--host", "0.0.0.0", "--port", "8000"]
