import {getStore} from "@netlify/blobs";
import {storeNamespace} from "./public-content.ts";
import {mediaStore,publicMediaHttp,type MediaBlobStore} from "../../src/lib/cms/publicMediaRuntime.ts";

export default async function handler(request:Request,context:{deploy:{context:string,id:string,published:boolean}}){
 const mode=process.env.LAVIVANTE_CMS_MODE?.trim()??"";
 const namespace=storeNamespace(mode,context.deploy);
 const property=process.env.LAVIVANTE_CMS_PROPERTY?.trim()??"";
 const encoded=process.env.LAVIVANTE_CMS_SIGNING_KEY?.trim()??"";
 if(process.env.LAVIVANTE_CMS_MEDIA_ENABLED!=="true"||!namespace||!/^[A-Za-z0-9_-]{1,80}$/.test(property)||!/^[A-Za-z0-9_-]{43}$/.test(encoded))
  return Response.json({status:"unavailable"},{status:503,headers:{"Cache-Control":"no-store"}});
 const key=Buffer.from(encoded,"base64url");
 if(key.length!==32||key.toString("base64url")!==encoded)return Response.json({status:"unavailable"},{status:503,headers:{"Cache-Control":"no-store"}});
 try{return await publicMediaHttp(request,{property,key,store:mediaStore(getStore({name:namespace,consistency:"strong"}) as MediaBlobStore,property)});}
 catch{return Response.json({status:"unavailable"},{status:503,headers:{"Cache-Control":"no-store"}});}
}
