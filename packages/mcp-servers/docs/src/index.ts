import { clone, type ServerDef, ToolError, tool } from "@opsdeck/mcp-kit";
import type { DocumentSeed, Vertical } from "@opsdeck/verticals";
import { z } from "zod";

const tokenize = (s: string): string[] => s.toLowerCase().match(/[a-z0-9-]+/g) ?? [];

/**
 * Documents with OCR text. Search is keyword ranking (BM25) for v0.1: no second model or key,
 * and deterministic for tests. Embeddings can replace `rank` without changing the tools.
 */
export class DocStore {
  docs: DocumentSeed[];
  constructor(v: Vertical) {
    this.docs = clone(v.documents);
  }

  rank(query: string, customerId?: string) {
    const q = tokenize(query);
    const pool = this.docs.filter((d) => !customerId || d.customerId === customerId || d.customerId === null);
    const toks = pool.map((d) => tokenize(`${d.title} ${d.text}`));
    const avg = toks.reduce((a, t) => a + t.length, 0) / Math.max(1, toks.length);
    const df = (term: string) => toks.filter((t) => t.includes(term)).length;
    return pool
      .map((d, i) => {
        const t = toks[i]!;
        let score = 0;
        for (const term of q) {
          const tf = t.filter((x) => x === term).length;
          if (!tf) continue;
          const idf = Math.log(1 + (pool.length - df(term) + 0.5) / (df(term) + 0.5));
          score += (idf * tf * 2.2) / (tf + 1.2 * (0.25 + 0.75 * (t.length / avg)));
        }
        return { doc: d, score };
      })
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score);
  }
}

export function docsServer(store: DocStore): ServerDef {
  return {
    name: "docs",
    version: "0.1.0",
    tools: [
      tool({
        name: "search_documents",
        description: "Search documents (declarations pages, handbooks, letters) by keywords.",
        input: { query: z.string().min(1), customer_id: z.string().optional() },
        annotations: { readOnlyHint: true },
        handler: ({ query, customer_id }) => {
          const hits = store.rank(query, customer_id).slice(0, 5);
          return {
            text: hits.length
              ? hits.map((h) => `${h.doc.id}: ${h.doc.title} — ${h.doc.text.slice(0, 160)}…`).join("\n")
              : `No documents match "${query}".`,
            data: {
              results: hits.map((h) => ({
                id: h.doc.id,
                title: h.doc.title,
                score: Number(h.score.toFixed(3)),
              })),
            },
          };
        },
      }),
      tool({
        name: "get_document",
        description: "Get a document's full text.",
        input: { document_id: z.string() },
        annotations: { readOnlyHint: true },
        handler: ({ document_id }) => {
          const d = store.docs.find((x) => x.id === document_id);
          if (!d) throw new ToolError(`No document ${document_id}`, "not_found");
          return { text: `${d.title}\n\n${d.text}`, data: { document: d } };
        },
      }),
      tool({
        name: "list_customer_documents",
        description: "List a customer's documents.",
        input: { customer_id: z.string() },
        annotations: { readOnlyHint: true },
        handler: ({ customer_id }) => {
          const ds = store.docs.filter((d) => d.customerId === customer_id);
          return {
            text: ds.map((d) => `${d.id}: ${d.title}`).join("\n") || "No documents.",
            data: { documents: ds.map(({ id, title, kind }) => ({ id, title, kind })) },
          };
        },
      }),
    ],
  };
}
