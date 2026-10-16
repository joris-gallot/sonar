# Deploying sonar

sonar runs on the ops VPS; Vector runs on every VPS and ships container logs to it over Tailscale.
Both are Dokploy **Compose** services built from this repository.

## 1. sonar on the ops VPS

1. In Dokploy, create a Compose service on the ops server from this repo, compose path `deploy/docker-compose.yml`.
2. Set its environment from `deploy/.env.example`:
   - `POSTGRES_PASSWORD`: a long random string.
   - `AUTH_SECRET`: output of `openssl rand -hex 32`.
   - `LOG_INGEST_TOKENS`: one `name:token` per VPS (`ops:…,apps:…`), tokens from `openssl rand -hex 32`. The name is the `host` shown in sonar.
   - `TAILSCALE_IP`: output of `tailscale ip -4` on the ops VPS.
3. Deploy, then open `http://<TAILSCALE_IP>:3100` from a device on the tailnet and create the account. Sonar has a single account; signing up needs the setup code printed in the container logs (`No account yet: … with setup code …`).

The port is bound to the Tailscale IP only, never to the public interface. Tailscale must be up when Docker starts the container; if it isn't, the restart policy retries until it is.

## 2. Vector on each VPS (ops and apps)

1. In Dokploy, create a Compose service on that server from this repo, compose path `deploy/vector/docker-compose.yml`.
2. Environment:
   - `SONAR_URL`: `http://<ops TAILSCALE_IP>:3100` (an IP: containers don't resolve MagicDNS names).
   - `SONAR_TOKEN`: this VPS's token from `LOG_INGEST_TOKENS`.
3. Deploy. Logs from every container on the host show up in sonar within a few seconds.

Vector keeps undelivered batches in a disk buffer (512 MB), so logs written while sonar is down arrive once it is back.

## Container labels

- `sonar.service=<name>`: the service name shown in sonar. Without it, sonar uses the Swarm service name, then the compose `project-service`, then the container name.
- `sonar.ignore=true`: the container's logs are not shipped (set on Vector itself).
