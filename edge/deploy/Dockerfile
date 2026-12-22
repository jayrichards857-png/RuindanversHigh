# The gateway for an ordinary computer (Intel, AMD or ARM), without a graphics card.
#
#   docker build -f deploy/Dockerfile -t realpass-edge .        (in the folder edge/)
#
# deploy/compose.yaml starts it with the right limits. No model is inside: see docs/hardware.md.

FROM python:3.12-slim-bookworm
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 PYTHONPATH=/app REALPASS_EDGE_DATA=/var/lib/realpass-edge
WORKDIR /app
COPY requirements.txt ./
# Exactly the packages that were tested, checked by their hashes.
RUN pip install --no-cache-dir --require-hashes --only-binary :all: -r requirements.txt
COPY realpass_edge realpass_edge
RUN useradd --system --uid 10001 --create-home --home-dir /var/lib/realpass-edge realpass && chmod 700 /var/lib/realpass-edge
USER realpass
VOLUME /var/lib/realpass-edge
ENTRYPOINT ["python", "-m", "realpass_edge"]
CMD ["run"]
