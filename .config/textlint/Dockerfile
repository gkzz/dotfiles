FROM node:24.23.0-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f
WORKDIR /opt/textlint
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN npm install --global --ignore-scripts pnpm@12.29.0 \
 && pnpm install --frozen-lockfile --ignore-scripts
COPY .config/textlint/.textlintrc.*.json ./
COPY .config/textlint/technical-target.cjs ./.config/textlint/
WORKDIR /work
USER node
# Docker can inject proxy credentials even when networking is disabled.
ENTRYPOINT ["/usr/bin/env", "-i", "PATH=/usr/local/bin:/usr/bin:/bin", "/usr/local/bin/node", "/opt/textlint/node_modules/textlint/bin/textlint.js", "--rules-base-directory", "/opt/textlint/node_modules", "--format", "json"]
