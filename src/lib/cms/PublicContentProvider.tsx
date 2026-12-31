"use client";
import { createContext,useContext,useEffect,useMemo,useState,type ReactNode } from "react";
import { parseSnapshot,publicCatalog,type ContentState } from "./contentCatalog";

import {validateMediaManifest,type MediaManifest} from "./publicMediaManifest";
import {EMPTY_PUBLIC_CONTENT,PUBLIC_CONTENT_PATH,type InitialPublicContent} from "./publicContentInitial";
const MediaContext=createContext<{manifest:MediaManifest|null;unavailable:boolean}>({manifest:null,unavailable:false});
const Context=createContext<ContentState>({status:"loading",snapshot:null});
const ENDPOINT=PUBLIC_CONTENT_PATH;
export function PublicContentProvider({children,initial=EMPTY_PUBLIC_CONTENT}:{children:ReactNode;initial?:InitialPublicContent}) {
  const [media,setMedia]=useState<{manifest:MediaManifest|null;unavailable:boolean}>(initial.media);
  const [state,setState]=useState<ContentState>(initial.content);
  useEffect(()=>{
    let active=true,last=initial.fetchedAt,seq=0;
    let abort:AbortController|undefined;
    async function refresh() {
      if(Date.now()-last<60000) return;
      last=Date.now();abort?.abort();abort=new AbortController();const id=++seq;
      try{
        const res=await fetch(ENDPOINT,{cache:"no-store",signal:abort.signal,credentials:"omit"});
        const data:unknown=await res.json();
        if(!active||id!==seq)return;
        if(res.ok){
          setState({status:"published",snapshot:parseSnapshot(data)});
          if(data&&typeof data==="object"&&"mediaStatus" in data){
            if(data.mediaStatus==="published"&&"mediaManifest" in data){
              try{setMedia({manifest:validateMediaManifest(data.mediaManifest),unavailable:false});}
              catch{setMedia(previous=>({...previous,unavailable:true}));}
            }
            else if(data.mediaStatus==="baseline")setMedia(previous=>previous.manifest?{...previous,unavailable:true}:{manifest:null,unavailable:false});
            else if(data.mediaStatus==="unavailable")setMedia(previous=>({...previous,unavailable:true}));
          }
          return;
        }
        if(data && typeof data==="object" && "status" in data &&
          ((res.status===503&&data.status==="disabled"&&!initial.productionExpected)||(res.status===404&&data.status==="baseline"))){
          // Only an intentional initial/disabled state permits bundled tariffs.
          // Once any publication was seen, never silently revert to bundled rates.
          setState(previous=>previous.snapshot?{status:"unavailable",snapshot:previous.snapshot}:{status:"bundled",snapshot:null});
        }else throw new Error("Unavailable");
      }catch{
        if(active&&id===seq) setState(previous=>({status:"unavailable",snapshot:previous.snapshot}));
      }
    }
    void refresh();
    window.addEventListener("focus",refresh);
    const onVisible=()=>{if(document.visibilityState==="visible")void refresh();};
    document.addEventListener("visibilitychange",onVisible);
    return()=>{active=false;abort?.abort();window.removeEventListener("focus",refresh);document.removeEventListener("visibilitychange",onVisible);};
  },[initial.fetchedAt,initial.productionExpected]);
  return <MediaContext.Provider value={media}><Context.Provider value={state}>{children}</Context.Provider></MediaContext.Provider>;
}
export function usePublishedPublicSite(){return useContext(Context).snapshot;}
export function usePublicCatalog(){
  const state=useContext(Context);
  const media=useContext(MediaContext);
  return useMemo(()=>publicCatalog(state,media.manifest,media.unavailable&&!media.manifest),[state,media]);
}

export function usePublicMedia(){return useContext(MediaContext).manifest;}
export function usePublicMediaUnavailable(){const media=useContext(MediaContext);return media.unavailable&&!media.manifest;}
