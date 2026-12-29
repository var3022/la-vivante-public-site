/** Preview receiver entry point. A host (e.g. a Netlify function) supplies
 * an isolated site store, an explicitly configured property and publishing key.
 * This module alone does not install a route, reach a provider or expose Ops. */
import { acceptPublication, readPublishedContent, type PublicationStore } from "./publicContentRuntime.ts";

const LIMIT = 128 * 1024;
type Config = { enabled: boolean; property: string; key: Uint8Array; store: PublicationStore; now?: () => number };
const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
function json(status: number, data: unknown): Response { return Response.json(data, {status,headers}); }

async function boundedBody(request: Request): Promise<string> {
  const size = request.headers.get("content-length");
  if (size !== null && (!/^\d+$/.test(size) || Number(size) > LIMIT)) throw new Error("Invalid size");
  if (!request.body) throw new Error("Missing body");
  const reader = request.body.getReader(), parts: Uint8Array[] = [];
  let count = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      count += chunk.value.byteLength;
      if (count > LIMIT) throw new Error("Invalid size");
      parts.push(chunk.value);
    }
    const bytes = new Uint8Array(count);
    let offset=0;
    for (const part of parts) { bytes.set(part,offset);offset+=part.byteLength; }
    return new TextDecoder("utf-8",{fatal:true}).decode(bytes);
  } catch (error) {
    await reader.cancel().catch(()=>undefined);
    throw error;
  } finally { reader.releaseLock(); }
}

/** The URL and property namespace are fixed by server configuration; no
 * request-provided storage key or property route parameter is used. */
export async function publicContentHttp(request: Request, config: Config): Promise<Response> {
  if (!config.enabled || !config.property || config.key.byteLength < 32) return json(503,{status:"disabled"});
  if (request.method === "GET") {
    try {
      const snapshot = await readPublishedContent(config.store);
      return snapshot ? json(200,snapshot) : json(404,{status:"unpublished"});
    } catch { return json(503,{status:"unavailable"}); }
  }
  if (request.method !== "POST") return new Response(null,{status:405,headers:{...headers,Allow:"GET, POST"}});
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type")??"")) return json(415,{status:"invalid"});
  const signature=request.headers.get("X-LaVivante-Publication-Signature")??"";
  if (!/^[a-f0-9]{64}$/.test(signature)) return json(401,{status:"unauthorized"});
  let body:string;
  try { body=await boundedBody(request); } catch { return json(400,{status:"invalid"}); }
  try {
    const result=await acceptPublication({body,signature,key:config.key,expectedProperty:config.property,
      now:config.now?.()??Date.now(),store:config.store});
    const status=result.status==="unauthorized"?401:result.status==="invalid"?400:result.status==="conflict"?409:200;
    return json(status,result);
  } catch {
    // Store failures and unknown write outcomes must not be reported as published.
    return json(503,{status:"unavailable"});
  }
}
