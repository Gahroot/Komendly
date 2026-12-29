# Komendly ads engine. Build context = repo root:
#   docker build -f engine/Dockerfile -t komendly-engine .

# whisper.cpp for Studio's kit/bin/transcribe.mjs (word timings of talking footage), offline, CPU only. Built static
# (no OpenMP, no shared libs) so the final image gets one ~2 MB binary; same pinned version as local Homebrew.
# AVX2/FMA baseline (every current x86 server); the model is small.en q5_1 (190 MB, DTW word alignment preset small.en).
FROM debian:bookworm-slim AS whisper
RUN apt-get update && apt-get install -y --no-install-recommends build-essential cmake git ca-certificates \
    && rm -rf /var/lib/apt/lists/*
RUN git clone --depth 1 --branch v1.9.5 https://github.com/ggml-org/whisper.cpp /w \
    && cmake -S /w -B /w/build -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DGGML_NATIVE=OFF \
      -DGGML_AVX=ON -DGGML_AVX2=ON -DGGML_FMA=ON -DGGML_F16C=ON -DGGML_OPENMP=OFF \
      -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_SERVER=OFF -DWHISPER_SDL2=OFF \
    && cmake --build /w/build -j"$(nproc)" --target whisper-cli \
    && strip /w/build/bin/whisper-cli && /w/build/bin/whisper-cli --help >/dev/null
ADD --checksum=sha256:bfdff4894dcb76bbf647d56263ea2a96645423f1669176f4844a1bf8e478ad30 \
    https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.en-q5_1.bin /opt/whisper/ggml-small.en-q5_1.bin
RUN chmod 0644 /opt/whisper/ggml-small.en-q5_1.bin

FROM node:22-bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive \
    NODE_ENV=production \
    PORT=4100 \
    MALLOC_ARENA_MAX=2 \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    HYPERFRAMES_NO_TELEMETRY=1 \
    HYPERFRAMES_NO_UPDATE_CHECK=1 \
    DO_NOT_TRACK=1

RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates openssl ffmpeg fontconfig tini \
      fonts-liberation fonts-noto-core fonts-noto-color-emoji fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --system app && useradd --system --gid app --create-home --home-dir /home/app app

# EZ Motion agent (EZ Coder's Motion mode) for the animated ad; pinned. Its bundle brings HyperFrames 0.8.82.
# 6.8.0: the agent that runs gpt-6.3-astra with video + audio perception (the read tool returns an .mp4's frames and
# soundtrack; needs @prestyj/ai >= 6.8). run-studio-agent.mjs finds ask-user in the old and the new layout.
RUN npm install -g @prestyj/cli@6.8.0 && npm cache clean --force
ENV EZMOTION_CLI_DIST=/usr/local/lib/node_modules/@prestyj/cli/dist


WORKDIR /app
RUN mkdir -p /app/engine /data /ms-playwright && chown app:app /app /app/engine /data /ms-playwright
# The engine imports ../src/lib/ads/contracts.ts and generates Prisma from ../prisma/schema.prisma.
COPY --chown=app:app prisma/schema.prisma prisma/schema.prisma
COPY --chown=app:app engine/package.json engine/package-lock.json engine/
COPY --chown=app:app engine/scripts/prisma-generate.mjs engine/scripts/prisma-generate.mjs

WORKDIR /app/engine
# devDependencies kept: the engine runs TS via tsx and the container test uses vitest.
# Install as app user so node_modules and /ms-playwright never need a duplicating chown -R layer.
RUN su -s /bin/sh app -c "HOME=/home/app npm ci --include=dev && HOME=/home/app npm cache clean --force"
# Playwright Chromium system deps (root) + browser binary (app user).
RUN ./node_modules/.bin/playwright install-deps chromium && rm -rf /var/lib/apt/lists/* \
    && su -s /bin/sh app -c "HOME=/home/app ./node_modules/.bin/playwright install chromium"
WORKDIR /app
COPY src/lib/ads/contracts.ts src/lib/ads/contracts.ts
COPY src/lib/follow-up/preview.ts src/lib/follow-up/preview.ts
COPY src/lib/follow-up/activation.ts src/lib/follow-up/activation.ts
COPY src/lib/follow-up/policy.ts src/lib/follow-up/policy.ts
COPY src/lib/follow-up/live.ts src/lib/follow-up/live.ts
COPY src/lib/follow-up/dispatch.ts src/lib/follow-up/dispatch.ts
COPY src/lib/follow-up/outcomes.ts src/lib/follow-up/outcomes.ts
COPY src/lib/owner-growth/contracts.ts src/lib/owner-growth/contracts.ts
COPY src/lib/owner-growth/draft.ts src/lib/owner-growth/draft.ts
COPY src/lib/owner-growth/enforce.ts src/lib/owner-growth/enforce.ts
COPY src/lib/owner-growth/reply-languages.ts src/lib/owner-growth/reply-languages.ts
COPY src/lib/owner-growth/localized-reply.ts src/lib/owner-growth/localized-reply.ts
COPY src/lib/owner-growth/internal-pilot.ts src/lib/owner-growth/internal-pilot.ts
COPY src/lib/owner-growth/pipeline.ts src/lib/owner-growth/pipeline.ts
COPY src/lib/owner-growth/person.ts src/lib/owner-growth/person.ts
COPY src/lib/owner-growth/followup.ts src/lib/owner-growth/followup.ts
COPY src/lib/owner-growth/followup-server.ts src/lib/owner-growth/followup-server.ts
COPY src/lib/owner-growth/heartbeat.ts src/lib/owner-growth/heartbeat.ts
COPY src/lib/owner-growth/heartbeat-server.ts src/lib/owner-growth/heartbeat-server.ts
COPY src/lib/owner-growth/onboarding.ts src/lib/owner-growth/onboarding.ts
COPY src/lib/shopify/follow-up-source.ts src/lib/shopify/follow-up-source.ts
COPY src/lib/shopify/fixture-payment.ts src/lib/shopify/fixture-payment.ts
COPY src/lib/ads/described-site.ts src/lib/ads/described-site.ts
COPY src/lib/ads/edit-contract.ts src/lib/ads/edit-contract.ts
COPY src/lib/ads/edit-access-rule.ts src/lib/ads/edit-access-rule.ts
COPY src/lib/ads/edit-layouts.ts src/lib/ads/edit-layouts.ts
COPY src/lib/ads/brand-refresh-contract.ts src/lib/ads/brand-refresh-contract.ts
COPY src/lib/ads/convert-contract.ts src/lib/ads/convert-contract.ts
COPY src/lib/writing-style.ts src/lib/writing-style.ts
COPY src/lib/ads/attribution.ts src/lib/ads/attribution.ts
COPY src/lib/ads/meta/core/ src/lib/ads/meta/core/
COPY src/lib/ads/google/core/ src/lib/ads/google/core/
COPY src/lib/ads/trial-confirm.ts src/lib/ads/trial-confirm.ts
COPY src/lib/ads/brand-freshness.ts src/lib/ads/brand-freshness.ts
COPY src/lib/testimonial/contracts.ts src/lib/testimonial/contracts.ts
COPY src/lib/studio/contracts.ts src/lib/studio/contracts.ts
COPY src/lib/reference-library/contracts.ts src/lib/reference-library/contracts.ts
COPY src/lib/reference-library/sound-bank.ts src/lib/reference-library/sound-bank.ts
COPY src/lib/reference-library/sound-score.ts src/lib/reference-library/sound-score.ts
COPY src/lib/reference-library/sound-render.ts src/lib/reference-library/sound-render.ts
COPY src/lib/reference-library/foley-scenes.ts src/lib/reference-library/foley-scenes.ts
COPY src/lib/reference-library/phrase.ts src/lib/reference-library/phrase.ts
COPY src/lib/reference-library/sound-studies.ts src/lib/reference-library/sound-studies.ts
COPY src/lib/hub/money-model.ts src/lib/hub/money-model.ts
COPY src/lib/ads/billing-config.ts src/lib/ads/billing-config.ts
COPY src/lib/ads/self-refund-rules.ts src/lib/ads/self-refund-rules.ts
COPY src/lib/ads/bfcm.ts src/lib/ads/bfcm.ts
COPY src/lib/ads/public-offer.ts src/lib/ads/public-offer.ts
COPY src/lib/ads/weekly-drop.ts src/lib/ads/weekly-drop.ts
COPY src/lib/ads/launch-guide.ts src/lib/ads/launch-guide.ts
COPY src/lib/ads/autopilot.ts src/lib/ads/autopilot.ts
COPY src/lib/ads/lifecycle/ src/lib/ads/lifecycle/
COPY src/lib/ads/bonus-access.ts src/lib/ads/bonus-access.ts
COPY src/lib/ads/bonuses/contracts.ts src/lib/ads/bonuses/contracts.ts
COPY src/lib/ads/referral-code.ts src/lib/ads/referral-code.ts
COPY src/lib/ads/coach/contracts.ts src/lib/ads/coach/contracts.ts
COPY src/lib/ads/coach/table.ts src/lib/ads/coach/table.ts
COPY src/lib/ads/coach/assess.ts src/lib/ads/coach/assess.ts
COPY src/lib/ads/coach/match.ts src/lib/ads/coach/match.ts
COPY src/lib/growth/systems.ts src/lib/growth/systems.ts
COPY src/lib/ai-gateway/core.ts src/lib/ai-gateway/core.ts
COPY src/lib/exec/ src/lib/exec/
COPY src/lib/internal-email.ts src/lib/internal-email.ts
COPY src/lib/spam-accounts.ts src/lib/spam-accounts.ts
COPY src/lib/revenue/experiments.ts src/lib/revenue/experiments.ts
COPY src/lib/revenue/economics.ts src/lib/revenue/economics.ts
COPY src/lib/revenue/constraints.ts src/lib/revenue/constraints.ts
COPY src/lib/revenue/rank.ts src/lib/revenue/rank.ts
COPY src/lib/revenue/snapshot.ts src/lib/revenue/snapshot.ts
COPY src/lib/growth/reels-core.ts src/lib/growth/reels-core.ts
COPY src/lib/growth/reels-learning.ts src/lib/growth/reels-learning.ts
COPY src/lib/kly/social-core.ts src/lib/kly/social-core.ts
COPY src/lib/growth/ad-check.ts src/lib/growth/ad-check.ts
COPY src/lib/shopify/store-data.ts src/lib/shopify/store-data.ts
COPY src/lib/kly/review-video.ts src/lib/kly/review-video.ts
COPY src/lib/growth/checkout-recovery.ts src/lib/growth/checkout-recovery.ts
COPY src/lib/growth/winback.ts src/lib/growth/winback.ts
COPY src/lib/offer-intel/ src/lib/offer-intel/
COPY src/lib/customer-intel/ src/lib/customer-intel/
COPY src/lib/growth/proof.ts src/lib/growth/proof.ts
COPY src/lib/growth/trade-playbooks-data.ts src/lib/growth/trade-playbooks-data.ts
COPY src/lib/revenue-lifecycle/ src/lib/revenue-lifecycle/
COPY src/lib/first-video-offer.ts src/lib/first-video-offer.ts
COPY src/lib/growth/free-tools.ts src/lib/growth/free-tools.ts
COPY src/lib/growth/industry-examples.ts src/lib/growth/industry-examples.ts
COPY src/lib/growth/ad-pages.ts src/lib/growth/ad-pages.ts
COPY src/lib/growth/vocabulary.ts src/lib/growth/vocabulary.ts
COPY src/lib/ads/industries.ts src/lib/ads/industries.ts
COPY src/lib/growth/monitor.ts src/lib/growth/monitor.ts
COPY src/lib/growth/viral-branding.ts src/lib/growth/viral-branding.ts
COPY src/lib/growth/ad-watch.ts src/lib/growth/ad-watch.ts
COPY src/lib/ads/outbound/copy.ts src/lib/ads/outbound/copy.ts
COPY src/lib/growth/review-gate.ts src/lib/growth/review-gate.ts
COPY src/lib/growth/ecosystem.ts src/lib/growth/ecosystem.ts
COPY src/lib/optimizer/ src/lib/optimizer/
COPY src/lib/product-intel/ src/lib/product-intel/
COPY src/lib/growth/organic/compare.ts src/lib/growth/organic/compare.ts
# Customer organic publisher (pure planner/guard/contracts; engine/src/growth/customer-organic.ts).
COPY src/lib/growth/organic/customer-contracts.ts src/lib/growth/organic/customer-contracts.ts
COPY src/lib/growth/organic/customer-guard.ts src/lib/growth/organic/customer-guard.ts
COPY src/lib/growth/organic/customer-planner.ts src/lib/growth/organic/customer-planner.ts
COPY src/lib/growth/organic/customer-publish-core.ts src/lib/growth/organic/customer-publish-core.ts
COPY src/lib/growth/adlib-scan.ts src/lib/growth/adlib-scan.ts
COPY src/lib/growth/adlib-report.ts src/lib/growth/adlib-report.ts
COPY src/lib/ads/billing-gates.ts src/lib/ads/billing-gates.ts
COPY src/lib/ads/client-workspaces.ts src/lib/ads/client-workspaces.ts
COPY src/lib/ads/results/insights.ts src/lib/ads/results/insights.ts
# Ozzy's AI marketing team (prd.md): shared rules, report wording, lead forms/alerts/retention.
COPY src/lib/ads/team/ src/lib/ads/team/
# Captain Ozzy (engine/src/captain): the shared contract only; src/lib/captain/server.ts is web-only (Prisma/Next).
COPY src/lib/captain/contracts.ts src/lib/captain/contracts.ts
COPY src/lib/captain/google-plan.ts src/lib/captain/google-plan.ts
# src/lib/ads/team/outcomes.ts (Captain outcomes tool) reads lead statuses from here.
COPY src/lib/ads/running/lead-inbox.ts src/lib/ads/running/lead-inbox.ts
COPY src/lib/ads/leads/ src/lib/ads/leads/
COPY src/lib/ops/ src/lib/ops/
COPY docs/ops/fixed-costs.json docs/ops/obligations.json docs/ops/
COPY src/lib/ads/meta/readiness.ts src/lib/ads/meta/readiness.ts
COPY src/lib/ads/subsuccess/ src/lib/ads/subsuccess/
# Komendly's own brand art (Ozzy poses + the mark) for Studio videos about Komendly (src/studio/brand-extras.ts).
COPY public/brand/ public/brand/

WORKDIR /app/engine
COPY --chown=app:app engine/ ./
# Shared files under /app/src (contracts, meta core) resolve packages from the engine's node_modules.
RUN ln -s /app/engine/node_modules /app/node_modules
RUN SHELL_BIN=$(find /ms-playwright -type f \( -name headless_shell -o -name chrome-headless-shell \) | head -n1) \
    && test -n "$SHELL_BIN" && ln -s "$SHELL_BIN" /opt/headless-shell && /opt/headless-shell --version \
    && mkdir -p /opt/capped-bin && ln -s /app/engine/scripts/ffmpeg-capped.sh /opt/capped-bin/ffmpeg

# Placed after npm ci and Playwright install so upstream yt-dlp releases never bust those heavy layers.
# yt-dlp (standalone x86_64 binary, no Python needed) for Studio "Remix any ad" links (studio_ingest). Latest release
# on purpose: platforms change their players often. Found via YTDLP_PATH or PATH.
ADD https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux /usr/local/bin/yt-dlp
RUN chmod 0755 /usr/local/bin/yt-dlp
COPY --from=whisper /w/build/bin/whisper-cli /usr/local/bin/whisper-cli
COPY --from=whisper /opt/whisper/ /opt/whisper/
ENV WHISPER_MODEL=/opt/whisper/ggml-small.en-q5_1.bin

USER app
# Every `ffmpeg` called by name (the engine's own encodes, the Studio agent's commands) goes through the same thread cap:
# 12 Dec one uncapped agent ffmpeg ran 215 threads next to two Studio turns and the container hit its task limit and restarted.
ENV PATH=/opt/capped-bin:$PATH
ENV HOME=/home/app
# EZMotion (HyperFrames) reuses Playwright's Chrome headless shell instead of
# `hyperframes browser ensure` (its downloader hangs in non-TTY builds).
ENV PRODUCER_HEADLESS_SHELL_PATH=/opt/headless-shell
# Caps ffmpeg's threads for HyperFrames encodes (host-core default was ~216 threads; container limit is 1,000 tasks).
# ffprobePath() derives ffprobe from the ffmpeg override's folder unless this is set (without it every motion probe failed).
ENV HYPERFRAMES_FFMPEG_PATH=/app/engine/scripts/ffmpeg-capped.sh \
    HYPERFRAMES_FFPROBE_PATH=/usr/bin/ffprobe

EXPOSE 4100
# tini forwards SIGTERM to node and (-s) registers as a child subreaper so it still reaps orphaned Chrome/ffmpeg
# grandchildren when the container runtime runs tini as PID 2 instead of PID 1 (without -s, zombies piled up / tini warned).
ENTRYPOINT ["/usr/bin/tini", "-s", "-g", "--"]
CMD ["node", "--import", "tsx", "src/main.ts"]
