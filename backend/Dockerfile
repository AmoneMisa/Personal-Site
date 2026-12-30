FROM python:3.13-slim-bookworm

WORKDIR /app

# Liberation and Carlito have the same letter widths as Arial/Times New
# Roman/Courier New and Calibri: without them LibreOffice substitutes a
# wider font and a converted DOCX gets different line and page breaks.
# Caladea (Cambria) is left out on purpose: it has no Cyrillic, so Russian text
# would mix two fonts in one line.
RUN apt-get update && apt-get install -y --no-install-recommends \
  build-essential \
  libffi-dev \
  python3-dev \
  ghostscript \
  fonts-dejavu-core \
  fonts-liberation \
  fonts-crosextra-carlito \
  libreoffice-core \
  libreoffice-writer \
  && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1

CMD ["uvicorn", "src.main:app", "--host", "0.0.0.0", "--port", "8000"]
