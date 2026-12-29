"use client";
import { createContext,useContext,useEffect,useMemo,useState,type ReactNode } from "react";
import { parseSnapshot,publicCatalog,type ContentState } from "./contentCatalog";

const Context=createContext<ContentState>({status:"loading",snapshot:null});
const ENDPOINT="/.netlify/functions/public-content";
export function PublicContentProvider({children}:{children:ReactNode}) {
  const [state,setState]=useState<ContentState>({status:"loading",snapshot:null});
  useEffect(()=>{
    let active=true,last=0,seq=0;
    let abort:AbortController|undefined;
    async function refresh() {
      if(Date.now()-last<60000) return;
      last=Date.now();abort?.abort();abort=new AbortController();const id=++seq;
      try{
        const res=await fetch(ENDPOINT,{cache:"no-store",signal:abort.signal,credentials:"omit"});
        const data:unknown=await res.json();
        if(!active||id!==seq)return;
        if(res.ok){setState({status:"published",snapshot:parseSnapshot(data)});return;}
        if(data && typeof data==="object" && "status" in data &&
          ((res.status===503&&data.status==="disabled")||(res.status===404&&data.status==="baseline"))){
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
  },[]);
  return <Context.Provider value={state}>{children}</Context.Provider>;
}
export function usePublishedPublicSite(){return useContext(Context).snapshot;}
export function usePublicCatalog(){
  const state=useContext(Context);
  return useMemo(()=>publicCatalog(state),[state]);
}
