FROM ubuntu:22.04

# Prevent interactive prompts
ENV DEBIAN_FRONTEND=noninteractive

# Install dependencies
RUN apt-get update && apt-get install -y \
    curl \
    wget \
    unzip \
    zip \
    tar \
    libcurl4 \
    libssl3 \
    screen \
    jq \
    procps \
    net-tools \
    openssl \
    && curl -fsSL https://deb.nodesource.com/setup_20.x | bash - \
    && apt-get install -y nodejs \
    && apt-get clean \
    && rm -rf /var/lib/apt/lists/*

# Create user (HF Spaces runs as uid 1000)
RUN useradd -m -u 1000 -s /bin/bash mcuser

# Set up directories
RUN mkdir -p /opt/minecraft /opt/minecraft/backups /opt/minecraft/api /opt/minecraft/public \
    && chown -R mcuser:mcuser /opt/minecraft

WORKDIR /opt/minecraft

# Create server directory (BDS will be downloaded at runtime)
RUN mkdir -p server && chown -R mcuser:mcuser server

# Copy project files
COPY --chown=mcuser:mcuser server.properties server.properties.default
COPY --chown=mcuser:mcuser start.sh start.sh
COPY --chown=mcuser:mcuser api/ api/
COPY --chown=mcuser:mcuser public/ public/

# Install Node.js dependencies
COPY --chown=mcuser:mcuser package.json package.json
RUN npm install --production && chown -R mcuser:mcuser node_modules

RUN chmod +x start.sh

# Expose ports
# 7860 = Web dashboard (HF Spaces default)
# 19132 = Bedrock MC (UDP)
EXPOSE 7860 19132/udp

USER mcuser

ENTRYPOINT ["./start.sh"]
