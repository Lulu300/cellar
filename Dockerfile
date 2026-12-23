# The official Node.js image, pinned by digest: a tag can be moved. Updating it: see RELEASING.md.
# .nvmrc names the same version, which CI tests with.
ARG NODE_IMAGE=node:26.15.0-alpine3.24@sha256:5ad993aa6dbdfde1ee44f2e9d3cfba127e9985815965d4269b7ade77b54a8392
# Same pnpm version as "packageManager" in package.json (checked by scripts/check-toolchain.mjs).
ARG PNPM_VERSION=12.29.0

FROM ${NODE_IMAGE} AS pnpm
ARG PNPM_VERSION
# Pin the store inside the BuildKit cache mount so pnpm never relocates it to /.pnpm-store on EXDEV.
ENV PNPM_CONFIG_STORE_DIR=/root/.local/share/pnpm/store
WORKDIR /app
# Install pnpm before copying package.json so a version bump does not bust this layer.
RUN npm install -g "pnpm@${PNPM_VERSION}"

# Strip "version" from package.json and pin its mtime so release version bumps keep the downstream
# pnpm install layers cached in BuildKit. The build stage still gets the real package.json via
# COPY . . before running vite build (which inlines __APP_VERSION__).
FROM ${NODE_IMAGE} AS manifest
WORKDIR /app
COPY package.json ./
RUN node -e 'const fs = require("node:fs"); const p = JSON.parse(fs.readFileSync("package.json", "utf8")); delete p.version; fs.writeFileSync("package.json", JSON.stringify(p, null, 2) + "\n"); fs.utimesSync("package.json", 0, 0);'

FROM pnpm AS build

# Copy lockfile and workspace config first so pnpm fetch stays cached across package.json changes.
# The cache mount keeps the pnpm store out of image layers and GHA cache exports.
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store \
    pnpm fetch

COPY --from=manifest /app/package.json ./
# No install scripts. The project's prepare script would fail, since the sources are not copied
# yet, and the build below does its work (Paraglide's compilation and svelte-kit sync). No
# dependency needs one either: esbuild's only checks its binary, and better-sqlite3 ships prebuilt
# binaries for musl on x64 and arm64, so the image needs no build tools. Only amd64 and arm64 are
# released: on a platform without a prebuilt binary, nothing compiles one.
RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --offline --ignore-scripts

# Copy source code (including the real package.json with its version for __APP_VERSION__)
COPY . .

# Build the application
RUN pnpm run build

# Separate production dependencies stage, copied before build/ in the final image so code-only
# releases reuse the unchanged node_modules layer on GHCR and NAS pulls.
FROM pnpm AS prod-deps

COPY pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store \
    pnpm fetch --prod

COPY --from=manifest /app/package.json ./
# adapter-node bundles the devDependencies into build/, so the runtime only needs the others. Not
# --no-optional: the native binaries of sharp, one per platform, are optional dependencies.
RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store \
    pnpm install --prod --frozen-lockfile --offline --ignore-scripts

# Strip files the server never loads from production node_modules:
# - the optional peers of drizzle-orm and sharp: kysely and type declarations. OpenTelemetry, also
#   one of them, stays: the MCP server loads it.
# - better-sqlite3: keep only prebuilds/linuxmusl-<arch>.node; stop the build if missing.
# - jspdf: keep only package.json, LICENSE* and dist/jspdf.node.min.js (browser bundles and
#   sourcemaps are unused on the server); stop the build if dist/jspdf.node.min.js is missing.
# - TypeScript declarations and sourcemaps across production node_modules.
# Finish by loading every production dependency, then generating a PDF with jspdf and a thumbnail with
# sharp, so that a file missing here, or any future packaging change of theirs, fails the build: the
# tests run with every package and would not notice.
RUN rm -rf node_modules/.pnpm/kysely@* node_modules/.pnpm/@types+* \
        node_modules/.pnpm/undici-types@* && \
    find node_modules -type l ! -exec test -e {} \; -delete && \
    cd node_modules/.pnpm/better-sqlite3@*/node_modules/better-sqlite3 && \
    test -f "prebuilds/linuxmusl-$(node -p process.arch).node" && \
    rm -r deps src && \
    find prebuilds -type f ! -name "linuxmusl-$(node -p process.arch).node" -delete && \
    cd /app/node_modules/.pnpm/jspdf@*/node_modules/jspdf && \
    test -f dist/jspdf.node.min.js && \
    find . -mindepth 1 -maxdepth 1 ! -name package.json ! -name 'LICENSE*' ! -name dist -exec rm -rf {} + && \
    find dist -mindepth 1 ! -name jspdf.node.min.js -delete && \
    find /app/node_modules -type f \( -name '*.map' -o -name '*.d.ts' -o -name '*.d.mts' -o -name '*.d.cts' \) -delete && \
    cd /app && \
    node --input-type=module -e "import { readFileSync } from 'node:fs'; for (const name of Object.keys(JSON.parse(readFileSync('package.json', 'utf8')).dependencies)) await import(name);" && \
    node -e "import('jspdf').then(({ jsPDF }) => { if (!new jsPDF().output('arraybuffer').byteLength) process.exit(1); })" && \
    node -e "import('sharp').then(({ default: sharp }) => sharp({ create: { width: 9, height: 9, channels: 3, background: '#833' } }).webp().toBuffer())"

# Production stage
FROM ${NODE_IMAGE} AS production

# Set working directory
WORKDIR /app

# Stable layers first so code-only releases reuse them on GHCR and NAS pulls.
COPY --from=prod-deps /app/node_modules ./node_modules
# The default CSV files, at the path the seeding reads them from
COPY --from=build /app/scripts/data ./scripts/data
# Only SQL migrations and their journal are needed at runtime; exclude dev-only snapshots.
COPY --from=build /app/drizzle/*.sql ./drizzle/
COPY --from=build /app/drizzle/meta/_journal.json ./drizzle/meta/

# The licence of libvips, which sharp brings, asks for its text to come with it (README-Docker.md)
COPY --from=build /app/licenses ./licenses

# Only the volume directories are writable by the app; a fresh named volume inherits this owner.
# Bind mounts keep the host owner, which must be uid 1000 or match `user:` (see README-Docker.md).
# Keep copied seed CSVs and migrations readable by uid 1000 even when built from a restrictive checkout.
RUN mkdir -p /app/data /app/static/uploads /app/csv-imports && \
    chown node:node /app/data /app/static/uploads /app/csv-imports && \
    chmod -R a+rX /app/scripts/data /app/drizzle /app/licenses

# Frequently changing application files last
COPY --from=build /app/build ./build
COPY --from=build /app/server.js ./
COPY --from=build /app/package.json ./

# The node user (uid 1000) comes with the official Node.js image
USER node

# Expose port
EXPOSE 3000

# Set environment variables
ENV NODE_ENV=production
ENV PORT=3000
ENV HOST=0.0.0.0
# Global cap on request bodies, just above the 500 MB that restore and the imports accept.
# Upload routes answer 413 before reading the body only when the request sends Content-Length;
# a chunked upload is read up to this cap before its file size is checked.
ENV BODY_SIZE_LIMIT=512M

# The only healthcheck: docker-compose.yml no longer defines one. / answers 200 (server.js).
# BusyBox wget avoids spawning Node every 30s; checking only the first status line rejects 3xx.
HEALTHCHECK --interval=30s --timeout=10s --start-period=40s --retries=3 \
    CMD wget -qS -Y off -T 5 --spider http://127.0.0.1:3000/ 2>&1 | head -n 1 | grep -Eq '^[[:space:]]*HTTP/1\.[01] 200([[:space:]]|$)' || exit 1

# Start the application (server.js applies ORIGIN, then starts build/)
CMD ["node", "server.js"]
