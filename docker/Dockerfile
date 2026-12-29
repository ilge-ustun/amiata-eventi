# Isolated collector: Playwright's Chromium in a virtual screen, Claude Code for reading screenshots,
# git for publishing. It sees only its own volumes, never the host's files.
FROM mcr.microsoft.com/playwright:v1.49.1-noble

RUN apt-get update && apt-get install -y --no-install-recommends \
      xvfb x11vnc novnc websockify git ca-certificates fluxbox \
    && rm -rf /var/lib/apt/lists/* \
    && npm install -g @anthropic-ai/claude-code

RUN mkdir -p /home/pwuser/.amiata /home/pwuser/.claude /home/pwuser/repo && chown -R pwuser:pwuser /home/pwuser
USER pwuser
ENV HOME=/home/pwuser \
    AMIATA_HOME=/home/pwuser/.amiata \
    AMIATA_HEADED=1 \
    DISPLAY=:99 \
    TZ=Europe/Rome
WORKDIR /home/pwuser
COPY --chown=pwuser:pwuser docker/entrypoint.sh /usr/local/bin/amiata
ENTRYPOINT ["/usr/local/bin/amiata"]
CMD ["cycle"]
