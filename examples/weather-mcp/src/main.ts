import { createWeatherServer } from "./index";

const port = Number(process.env.PORT ?? 4200);
const { app } = createWeatherServer();
const server = Bun.serve({ port, fetch: app.fetch });
console.log(`Weather MCP server: add http://localhost:${server.port}/mcp on the Connected tools page`);
