# twx-kit

Reads IBM Business Automation Workflow `.twx` exports into a plain, UI-independent model: BPDs, services, scripts, mappings, business objects, exposed process values, environment variables and undercover agents, each with its stable id and name.

It is shared by two tools in this repository:

- **Lanescope**, the read-only diagram viewer (`packages/lanescope`).
- **tw-mock** (planned), a test runner for server-side BAW scripts.

## Status

Work in progress. The API is **not stable** and the package is not published. Today it holds the raw model types only (`src/model.ts`); see [docs/design.md](docs/design.md) for the plan.

## License

Apache-2.0. Not affiliated with, endorsed by or sponsored by IBM. IBM and Business Automation Workflow are trademarks of International Business Machines Corporation.
