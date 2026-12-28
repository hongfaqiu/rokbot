# `@rokbot/host`

Self-hosted RokBot Host runtime built with Node.js, TypeScript, and SQLite.

Implements `spec/API_CONTRACT.md`, uses `@rokbot/protocol`, and integrates with `boxd` (`rokbot-box/v1`).

## Commands

```bash
# From repository root
pnpm --filter @rokbot/host build
pnpm --filter @rokbot/host test
```

## HarmonyOS NEXT

In **Devices & Sessions**, generate a HarmonyOS pairing code or QR. You can also
sign in to the client with a Host username and password. The same admin page accepts a
Huawei AGC service account for offline device notifications. In **Updates &
Releases**, upload a signed `.hap` or `.app` to serve it through the Host's
authenticated HarmonyOS update feed.

## License

[GNU AGPL-3.0-or-later + No Claude Exclusion Rider](../../LICENSE) (`LicenseRef-AGPL-3.0-or-later-NoClaude`). Free to self-host and modify under network-copyleft terms (including the No Claude Exclusion Rider). Separate commercial licenses are available.
