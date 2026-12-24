// Explicit local synthetic preview. All state is in-memory SQLite; exits erase it.
// No Cloudflare resources, credentials, network payment calls, or production data.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { handleSandbox } from "../booking-gateway/src/worker.ts";
import { openSandboxDb } from "./booking-gateway-sqlite.mjs";

const schema = readFileSync(new URL("../booking-gateway/schema.sql",import.meta.url),"utf8");
const demo = openSandboxDb(schema);
const host="127.0.0.1", port=8787, origin="http://"+host+":"+port;
const env={BOOKING_SANDBOX_ENABLED:"synthetic-local-only",DB:demo.db};
const server=createServer(async(req,res)=>{
  try{
    const method=req.method??"GET";
    const chunks=[];let size=0;
    for await(const chunk of req){
      size+=chunk.length;if(size>8192){res.writeHead(413,{"content-type":"application/json"});res.end('{"error":"Synthetic request too large"}');return;}chunks.push(chunk);
    }
    const url=new URL(req.url??"/",origin);
    const request=new Request(url,{method,headers:Object.entries(req.headers).flatMap(([key,value])=>
      value===undefined?[]:Array.isArray(value)?value.map(v=>[key,v]):[[key,value]]),
      body:method==="GET"||method==="HEAD"?undefined:Buffer.concat(chunks)});
    const response=await handleSandbox(request,env);
    res.writeHead(response.status,Object.fromEntries(response.headers.entries()));
    res.end(Buffer.from(await response.arrayBuffer()));
  }catch{res.writeHead(503,{"content-type":"application/json"});res.end('{"error":"Synthetic sandbox unavailable"}');}
});
server.listen(port,host,()=>console.log("Synthetic booking sandbox only: "+origin));
server.on("error",()=>{console.error("Cannot open the local synthetic port "+port+"; stop any existing demo.");process.exitCode=1;demo.close();});
for(const signal of ["SIGINT","SIGTERM"])process.once(signal,()=>server.close(()=>demo.close()));
