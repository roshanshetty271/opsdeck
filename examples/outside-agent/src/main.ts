import { createOutsideAgent } from "./agent";

const port = Number(process.env.PORT ?? 4300);
const server = Bun.serve({ port, fetch: createOutsideAgent().fetch, idleTimeout: 0 });
console.log(`Reference outside agent on http://localhost:${server.port}/agent (AG-UI over SSE)`);
