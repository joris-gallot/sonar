# Deploying sonar

sonar runs on the ops VPS; Vector runs on every VPS and ships container logs and host and container metrics to it over Tailscale.
Both are Dokploy **Compose** services whose compose files come from this repository.

## 1. sonar on the ops VPS

The image is built by GitHub Actions (`Deploy` workflow, run manually), pushed to the private registry, then Dokploy redeploys the compose service.

1. In Dokploy, create a Compose service on the ops server from this repo, compose path `deploy/docker-compose.yml`. Dokploy must be logged in to the registry to pull the image.
2. Set its environment from `deploy/.env.example`:
   - `SONAR_IMAGE`: `<registry>/sonar:latest`.
   - `POSTGRES_PASSWORD`: a long random string.
   - `AUTH_SECRET`: output of `openssl rand -hex 32`.
   - `LOG_INGEST_TOKENS`: one `name:token` per VPS (`ops:…,apps:…`), tokens from `openssl rand -hex 32`. The name is the `host` shown in sonar.
   - `ERROR_RETENTION_DAYS`: days of error events kept (e.g. 90).
   - `TRAFFIC_RETENTION_DAYS`: days of website pageviews and events kept (e.g. 180).
   - `UPTIME_RETENTION_DAYS`: days of uptime check results kept, at least 30 (e.g. 90).
   - `METRICS_RETENTION_DAYS`: days of server and container metrics kept, at least 3 (e.g. 30).
   - `INBOX_APP_KEYS`: one `name:key` per app sending feedback and crash reports (`reviu:…,kinora:…`), keys from `openssl rand -hex 32`. The name is the app shown in the inbox.
   - `GOOGLE_SERVICE_ACCOUNT_JSON` (optional): the Google service account key file's whole JSON, for the Search Console tools. Add the account's email as a user of each Search Console property it should read.
   - `SONAR_DOMAIN`: the UI's public domain, with a DNS record pointing at the ops VPS.
   - `TAILSCALE_IP`: output of `tailscale ip -4` on the ops VPS.
3. In the GitHub repo, add the secrets `DOCKER_REGISTRY`, `DOCKER_REGISTRY_USERNAME`, `DOCKER_REGISTRY_PASSWORD`, `DOKPLOY_URL`, `DOKPLOY_API_KEY` and `DOKPLOY_COMPOSE_ID` (the compose service's id).
4. Run the `Deploy` workflow, then open `https://<SONAR_DOMAIN>` and create the account. Sonar has a single account; signing up needs the setup code printed in the container logs (`No account yet: … with setup code …`).

The UI goes through Dokploy's Traefik (labels in the compose file, not the Domains tab), with a Let's Encrypt certificate. Traefik doesn't route `/ingest/logs`, `/ingest/metrics` and `/ingest/containers`: Vector's ingest is reachable only on port 3100, bound to the Tailscale IP. Tailscale must be up when Docker starts the container; if it isn't, the restart policy retries until it is. Sign in through the domain: on `http://<TAILSCALE_IP>:3100` the browser drops the secure session cookie.

## 2. Vector on each VPS (ops and apps)

1. In Dokploy, create a Compose service on that server from this repo, compose path `deploy/vector/docker-compose.yml`.
2. Environment:
   - `SONAR_URL`: `http://<ops TAILSCALE_IP>:3100` (the IP, also on the ops VPS itself).
   - `SONAR_TOKEN`: this VPS's token from `LOG_INGEST_TOKENS`.
3. Deploy. Logs from every container on the host show up in sonar within a few seconds.

Vector uses the host network: from a Docker bridge network, the host's own Tailscale IP is unreachable, so Vector on the ops VPS couldn't reach sonar.

Vector keeps undelivered batches in disk buffers (512 MB for logs, 256 MB for metrics), so what happens while sonar is down arrives once it is back.

Metrics come from Vector's `host_metrics` source every 30 s: it reads the host's `/proc` and `/sys`, mounted read-only (`PROCFS_ROOT`, `SYSFS_ROOT`). Disk space is the root filesystem's; containers are found through their cgroups (`system.slice/docker-<id>.scope` or `docker/<id>`). Every minute Vector also reads the running containers' names and labels from Docker's `config.v2.json` files (`/var/lib/docker/containers`, mounted read-only), so sonar can name them.

## Container labels

- `sonar.service=<name>`: the service name shown in sonar. Without it, sonar uses the Swarm service name, then the compose `project-service`, then the container name.
- `sonar.ignore=true`: the container's logs are not shipped (set on Vector itself).
