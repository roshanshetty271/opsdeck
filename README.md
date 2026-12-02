# OpsDeck

An AI team on one screen. Each agent has one job and its own chat; staff work with them in group chats, and every action an agent takes goes through a gateway that checks policy, asks a person when it should, and writes an audit trail.

> Work in progress. [PLAN.md](PLAN.md) is the build plan and [docs/decisions.md](docs/decisions.md) explains each choice.

## Run it locally

```bash
bun install
bun run db:up          # Postgres (pgvector) and Mailpit, via Docker
bun run dev
```

No API key is needed: with `OPSDECK_LLM_API_KEY` blank, a scripted mock model plays the demo.

## License

MIT. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
