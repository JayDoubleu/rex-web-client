# rex-web hub for Fly.io: Tailscale and the rex-web bridge, nothing else.
# Build from the repository root: fly deploy --config deploy/fly/fly.toml (the build context is the repository root).
FROM docker.io/tailscale/tailscale:v1.106.4 AS tailscale

FROM docker.io/library/python:3.13-slim-trixie
COPY --from=tailscale /usr/local/bin/tailscaled /usr/local/bin/tailscale /usr/local/bin/
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates iptables iproute2 \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY pyproject.toml README.md LICENSE ./
COPY rexweb ./rexweb
RUN pip install --no-cache-dir . && useradd --system --home /app rexweb
COPY deploy/fly/entrypoint.sh /app/entrypoint.sh
# fly ssh console runs as root; the enrolment code must belong to the user that runs rex-web.
RUN printf '#!/bin/sh\nexec su -s /bin/sh rexweb -c "rex-web enroll"\n' > /usr/local/bin/rex-web-enroll \
    && chmod 755 /usr/local/bin/rex-web-enroll
ENTRYPOINT ["/app/entrypoint.sh"]
