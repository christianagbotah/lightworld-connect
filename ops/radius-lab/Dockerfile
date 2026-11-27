FROM ubuntu:24.04
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends freeradius freeradius-utils openssl python3 iproute2 && rm -rf /var/lib/apt/lists/*
COPY run.sh /usr/local/bin/lwc-radius-lab
RUN chmod 0755 /usr/local/bin/lwc-radius-lab
ENTRYPOINT ["/usr/local/bin/lwc-radius-lab"]
