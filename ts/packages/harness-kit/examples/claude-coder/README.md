# claude-coder example

Minimal workspace harness: the Claude Agent SDK wrapped by `@agentsky/harness-kit`.

Neither the kit nor this example is published to npm. Publish them under your own
scope and pin that version in `harness.json` (`"npx": { "package": "<name>@<version>" }`),
or ship a `binary` archive: the example directory with `node_modules` installed for
`--os=linux --cpu=x64` (the kit and `@anthropic-ai/claude-agent-sdk`), a launcher
script, and the archive's `sha256` in the profile. The agent reads
`ANTHROPIC_API_KEY` (and `ANTHROPIC_BASE_URL` if set) from the agent's secrets.

## Register with AgentSky

```sh
# Validate the profile locally
sky harness verify .

# Push it to your workspace (creates or submits a new version)
sky harness push . --version 0.1.0

# Run conformance against the catalog listing
sky harness verify . --handle @your_workspace/claude_coder_example
```
