// Firefox syncs keys independently. Only the writer of a device head replaces it.
// Never infer a deletion from a missing head, missing part, or empty cache.
import {validateSnapshot} from './shared.js';

export const format=1;
const headPrefix='sync.head.';
const partPrefix=(device,seq)=>'sync.'+format+'.'+device+'.'+seq+'.';
const deviceKey=k=>/^[a-z0-9-]{1,64}$/i.test(k) && !(k in Object.prototype);
const count=n=>Number.isSafeInteger(n) && n>=0;
const jsonBytes=value=>new TextEncoder().encode(JSON.stringify(value)).length;

export function readRevisions(data) {
  const keys=Object.keys(data).filter(k=>k.startsWith(headPrefix));
  if (keys.some(k=>Number.isInteger(data[k]?.format) && data[k].format!==format))
    return {status:'incompatible'};
  const revisions=[];
  for (const key of keys) {
    const author=key.slice(headPrefix.length),head=data[key];
    if (!deviceKey(author) || !head || head.format!==format || !count(head.seq) || !head.seq ||
        !count(head.parts) || !head.parts || head.parts>512 || !head.seen ||
        typeof head.seen!=='object' || Array.isArray(head.seen) ||
        Object.entries(head.seen).some(([k,n])=>!deviceKey(k) || !count(n)))
      return {status:'invalid'};
    let text='';
    for (let i=0;i<head.parts;i++) {
      const part=data[partPrefix(author,head.seq)+i];
      if (part===undefined) return {status:'incomplete'};
      if (typeof part!=='string') return {status:'invalid'};
      text+=part;
    }
    try {
      const body=JSON.parse(text);
      // Older versions require exactly the original v1 payload fields. The
      // optional head field travels atomically with the referenced revision.
      if (Object.hasOwn(body,'assignmentDefault')) return {status:'invalid'};
      if (Object.hasOwn(head,'assignmentDefault')) body.assignmentDefault=head.assignmentDefault;
      validateSnapshot(body);
      revisions.push({author,seq:head.seq,seen:head.seen,body});
    } catch {return {status:'invalid'};}
  }
  return {status:'ready',revisions};
}

function split(body) {
  const result=[];
  let chunk='',size=0;
  // Account for JSON string escaping in the storage quota. Never split a surrogate pair.
  for (const symbol of JSON.stringify(body)) {
    const bytes=jsonBytes(symbol)-2;
    if (size+bytes>7900) {
      result.push(chunk);
      chunk='';
      size=0;
    }
    chunk+=symbol;
    size+=bytes;
  }
  result.push(chunk);
  return result;
}

export async function publish(area,meta,body) {
  const data=await area.get(null),key=headPrefix+meta.device;
  const status=readRevisions(data).status;
  if (status!=='ready') return {status};
  // A crash after committing the head can leave the local counter one behind.
  const seq=Math.max(meta.seen[meta.device]??0,data[key]?.seq??0)+1;
  const prefix=partPrefix(meta.device,seq);
  const {assignmentDefault=null,...payload}=validateSnapshot(body);
  const chunks=split(payload);
  const parts=Object.fromEntries(chunks.map((s,i)=>[prefix+i,s]));
  const head={format,seq,parts:chunks.length,seen:meta.seen,assignmentDefault};
  const next={...data,...parts,[key]:head};
  const sizes=Object.keys(next).map(k=>new TextEncoder().encode(k).length+jsonBytes(next[k]));
  if (sizes.length>512 || sizes.some(n=>n>8192) || sizes.reduce((a,b)=>a+b,0)>102400)
    throw Error('Sync storage is full.');
  await area.set(parts);
  const fresh=await area.get(null);
  if (readRevisions(fresh).status==='incompatible') return {status:'incompatible'};
  await area.set({[key]:head});
  const old=Object.keys(data).filter(k=>k.startsWith('sync.1.'+meta.device+'.') && !k.startsWith(prefix));
  if (old.length) await area.remove(old).catch(()=>{});
  return {status:'ready',seq};
}
