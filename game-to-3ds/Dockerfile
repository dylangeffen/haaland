# Full pipeline image: devkitARM + libctru + citro2d (from devkitPro),
# makerom + bannertool (CIA packaging) and Node 22 for the web app.
FROM devkitpro/devkitarm:latest

ARG MAKEROM_VERSION=v0.18.4
ARG BANNERTOOL_VERSION=1.2.0

RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates unzip xz-utils \
 && curl -fsSL https://deb.nodesource.com/setup_22.x | bash - \
 && apt-get install -y --no-install-recommends nodejs \
 && rm -rf /var/lib/apt/lists/*

# makerom (Project_CTR) and bannertool (Steveice10/buildtools), pinned releases.
RUN set -eux; \
    cd /tmp; \
    curl -fsSLo makerom.zip "https://github.com/3DSGuy/Project_CTR/releases/download/makerom-${MAKEROM_VERSION}/makerom-${MAKEROM_VERSION}-ubuntu_x86_64.zip"; \
    unzip -o makerom.zip -d makerom; \
    install -m 0755 "$(find makerom -type f -name makerom | head -n1)" /usr/local/bin/makerom; \
    curl -fsSLo bannertool.zip "https://github.com/Steveice10/bannertool/releases/download/${BANNERTOOL_VERSION}/bannertool.zip"; \
    unzip -o bannertool.zip -d bannertool; \
    install -m 0755 bannertool/linux-x86_64/bannertool /usr/local/bin/bannertool; \
    rm -rf /tmp/makerom* /tmp/bannertool*; \
    makerom -help >/dev/null 2>&1 || true; \
    bannertool >/dev/null 2>&1 || true

ENV DEVKITPRO=/opt/devkitpro \
    DEVKITARM=/opt/devkitpro/devkitARM \
    PATH=/opt/devkitpro/tools/bin:/opt/devkitpro/devkitARM/bin:$PATH \
    NODE_ENV=production \
    PORT=3000 \
    JOBS_DIR=/data/jobs

WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci --omit=dev
COPY . .

VOLUME ["/data"]
EXPOSE 3000
CMD ["node", "server.js"]
