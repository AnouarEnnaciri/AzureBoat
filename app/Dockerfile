# AzureBoat smoke app image. Small, non-root, no secrets baked in.
# The base image is pinned by tag so that rebuilds pick up patch releases; CI scans every build.
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

# Apply Debian security fixes released after the base image was built (CI's Trivy gate fails on fixable HIGH/CRITICAL).
RUN apt-get update \
 && apt-get upgrade -y --no-install-recommends \
 && rm -rf /var/lib/apt/lists/*

# A dedicated unprivileged user: if the app is compromised, it is not root in the container.
RUN groupadd --system --gid 10001 app \
 && useradd --system --uid 10001 --gid app --no-create-home --shell /usr/sbin/nologin app

WORKDIR /app

# Dependencies first: this layer is cached until requirements.txt changes.
COPY requirements.txt .
RUN pip install -r requirements.txt

COPY main.py .

USER 10001:10001
EXPOSE 8000
CMD ["python", "main.py"]
