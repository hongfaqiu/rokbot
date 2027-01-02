# `box` (`boxd`)

Sandboxed Linux cloud computer daemon (`rokbot-box/v1`) and Docker Compose stack for RokBot.

- Protocol specification: [`PROTOCOL.md`](PROTOCOL.md)
- Compose stack: [`docker-compose.yml`](docker-compose.yml) (GHCR default) · [`docker-compose.dockerhub.yml`](docker-compose.dockerhub.yml) (Docker Hub mirror)

```bash
# Default (GHCR prebuilt multi-arch images)
docker compose pull && docker compose up -d

# Switch to Docker Hub public mirror
docker compose -f docker-compose.yml -f docker-compose.dockerhub.yml pull
docker compose -f docker-compose.yml -f docker-compose.dockerhub.yml up -d

# Or build locally from source
docker compose up -d --build
```

## License

[GNU AGPL-3.0-or-later + No Claude Exclusion Rider](../LICENSE) (`LicenseRef-AGPL-3.0-or-later-NoClaude`). Free to self-host and modify under network-copyleft terms (including the No Claude Exclusion Rider). Separate commercial licenses are available.
