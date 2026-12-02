import { getVertical } from "@opsdeck/verticals";
import { createPortalApp } from "./app";
import { PortalStore } from "./store";

const port = Number(process.env.PORT ?? 4100);
const app = createPortalApp(new PortalStore(getVertical(process.env.OPSDECK_VERTICAL ?? "insurance")));
export default { port, fetch: app.fetch };
console.log(`Carrier portal on http://localhost:${port}`);
