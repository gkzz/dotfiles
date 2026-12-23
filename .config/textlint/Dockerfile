FROM node:24.22.3-bookworm-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530
WORKDIR /opt/textlint
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN npm install --global --ignore-scripts pnpm@12.24.0 \
 && pnpm install --frozen-lockfile --ignore-scripts
COPY .config/textlint/.textlintrc.*.json ./
COPY .config/textlint/technical-target.cjs ./.config/textlint/
WORKDIR /work
USER node
# Docker can inject proxy credentials even when networking is disabled.
ENTRYPOINT ["/usr/bin/env", "-i", "PATH=/usr/local/bin:/usr/bin:/bin", "/usr/local/bin/node", "/opt/textlint/node_modules/textlint/bin/textlint.js", "--rules-base-directory", "/opt/textlint/node_modules", "--format", "json"]
