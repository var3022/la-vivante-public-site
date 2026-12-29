import { getStore } from "@netlify/blobs";
import {mediaStore,type MediaBlobStore} from "../../src/lib/cms/publicMediaRuntime.ts";
import { publicContentHttp } from "../../src/lib/cms/publicContentHttp.ts";
import { immutableBlobPublicationStore, initialBaselineAllowed, type BlobStoreLike } from "../../src/lib/cms/publicContentRuntime.ts";

type Deploy = { context: string; id: string; published: boolean };
const response = (status: number, state: string) => Response.json({ status: state },{
  status,headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"},
});

export function storeNamespace(mode: string, deploy: Deploy): string | null {
  if (mode === "production" && deploy.context === "production" && deploy.published) return "lavivante-cms-production-v1";
  // Even a mis-scoped production key cannot reach production blobs from a preview.
  // Every explicitly enabled preview is isolated to its own deploy ID.
  if (mode === "preview" && ["deploy-preview","branch-deploy"].includes(deploy.context)
      && /^[a-zA-Z0-9_-]{1,80}$/.test(deploy.id)) return "lavivante-cms-preview-" + deploy.id;
  return null;
}

export default async function handler(request: Request, context: { deploy: Deploy }) {
  const mode=process.env.LAVIVANTE_CMS_MODE?.trim() || "";
  if(!mode) return response(503,"disabled");
  const storeName = storeNamespace(mode,context.deploy);
  if (!storeName) return response(503,"unavailable");
  const property=process.env.LAVIVANTE_CMS_PROPERTY?.trim() || "";
  const encodedKey=process.env.LAVIVANTE_CMS_SIGNING_KEY?.trim() || "";
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(property) || !/^[A-Za-z0-9_-]{43}$/.test(encodedKey)) return response(503,"unavailable");
  const key=Buffer.from(encodedKey,"base64url");
  if(key.length!==32 || key.toString("base64url")!==encodedKey) return response(503,"unavailable");
  // No caller-selected property, namespace, bucket, URL, or raw HTML.
  try {
    const blob=getStore({name:storeName,consistency:"strong"}) as BlobStoreLike;
    const result=await publicContentHttp(request,{enabled:true,property,key,store:immutableBlobPublicationStore(blob,property)});
    if(request.method==="GET"&&result.status===404&&mode==="production"&&process.env.LAVIVANTE_CMS_ALLOW_INITIAL_BASELINE==="true"){
      if(await initialBaselineAllowed(blob,property))return response(404,"baseline");
    }
    if(request.method==="GET"&&result.ok&&process.env.LAVIVANTE_CMS_MEDIA_ENABLED==="true"){
      const content=await result.json();
      try{
        const galleryStore=mediaStore(blob as unknown as MediaBlobStore,property);
        const media=await galleryStore.read();
        const mediaStatus=media?"published":await galleryStore.initialized()?"unavailable":"baseline";
        return Response.json({...content,mediaStatus,mediaManifest:media?.manifest??null},{headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
      }catch{return Response.json({...content,mediaStatus:"unavailable"},{headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});}
    }
    return result;
  } catch { return response(503,"unavailable"); }
}
