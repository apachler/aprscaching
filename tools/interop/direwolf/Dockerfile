# Direwolf (WB2OSZ) — the soundcard AFSK modem real stations run, from Ubuntu's archive (GPL-2,
# installed at build, never vendored). Two instances of this image modulate and demodulate Bell-202
# 1200 bd AFSK at each other; start.sh wires the audio path.
FROM ubuntu:24.04@sha256:168a88cc61bdd95c8f871e3903d4e0a525e340c2b28a70dadd6d1503ecc7c391
RUN apt-get update && apt-get install -y --no-install-recommends direwolf socat \
  && rm -rf /var/lib/apt/lists/*
COPY start.sh /start.sh
RUN chmod +x /start.sh && useradd --create-home dw
# Direwolf needs no privileges, and warns when it runs as root
USER dw
WORKDIR /home/dw
EXPOSE 8000 8001 7355/udp
CMD ["/start.sh"]
