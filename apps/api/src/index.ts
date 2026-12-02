import { createApp } from "./app";

const port = Number(process.env.PORT ?? 3000);
const app = createApp();

export default { port, fetch: app.fetch };
console.log(`OpsDeck API on http://localhost:${port}`);
