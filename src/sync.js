import {blank,combine,equal,fold,project,resolveChoice} from './shared.js';
import {readRevisions,publish} from './sync-store.js';
import {applyJob,checkAppearance,findMatches} from './sync-apply.js';

const clone=value=>structuredClone(value);
const message={
  incompatible:'Sync paused. Update the extension to read this format. Settings are read-only.',
  incomplete:'Waiting for the rest of a shared change. Local settings are retained.',
  invalid:'Invalid shared settings. Check the other computer. No changes were applied.',
  error:'Sync could not finish. Check storage space, Firefox containers and open tabs, then retry.',
  conflict:'Resolve competing changes in Settings → Sync.',
  pending:'A local change is waiting to be published.'
};

function initialize(meta) {
  meta.view??=clone(meta.base);
  meta.conflicts??=[];
  meta.history??={};
  if (meta.seen[meta.device]) meta.history[meta.seen[meta.device]]??=clone(meta.view);
  return meta;
}

function visible(meta,status) {
  const conflicts=meta?.conflicts??[];
  if (status==='ready' && conflicts.length) status='conflict';
  return {enabled:!!meta,status,conflicts,pendingDeletions:meta?.job?.remove??[],
    warning:message[status],lastReceived:meta?.lastReceived};
}

export function sharing(api,model,queue,activate) {
  const {local,sync}=api.storage;
  let meta=null,review=null,status='off',recovery=false;
  const inspect=async()=>readRevisions(await sync.get(null));
  const summary=()=>({...visible(meta,status),readOnly:locked(),mapping:meta?.mapping,recovery});
  const locked=()=>status==='incompatible' || !!meta?.job;
  function writable() {
    if (locked()) throw Error(message[status]??'Finish the pending sync change first.');
  }
  function report(next) {
    if (status!==next) model.revision++;
    status=next;
  }
  const store=async next=>{
    await local.set({syncState:next});
    meta=next;
  };

  // Capture an offline edit independently of the browser's per-key sync cache.
  async function capture(removed) {
    if (!meta || meta.job || status==='incompatible') return;
    const next=clone(meta);
    const body=project(model.settings,next,removed);
    if (equal(body,meta.view)) {
      meta.names=next.names;
      return;
    }
    next.view=body;
    next.pending=true;
    await store(next);
  }
  async function flush() {
    if (!meta?.pending || meta.job || status!=='ready' || meta.conflicts.length) return;
    const next=clone(meta);
    const result=await publish(sync,next,next.view);
    if (!result.seq) return report(result.status);
    next.seen[next.device]=result.seq;
    next.history[result.seq]=clone(next.view);
    // Keep local storage bounded even before a second computer has joined.
    // The common base and outstanding conflicts are stored independently.
    for (const seq of Object.keys(next.history)) if (+seq<result.seq-15) delete next.history[seq];
    next.pending=false;
    await store(next);
  }

  // Local storage and Firefox identities have separate commit points.
  // Leave the job on disk until both operations have succeeded.
  async function finish() {
    const next=clone(meta);
    const guard=async()=>{
      const current=await inspect();
      if (current.status!=='ready') {
        report(current.status);
        return false;
      }
      return true;
    };
    model.paused=true;
    try {
      const settings=await applyJob(api,model.settings,next,()=>store(clone(next)),guard);
      next.view=next.job.body;
      delete next.job;
      await local.set({settings,syncState:next});
      meta=next;
      activate(settings);
      report('ready');
    } finally {model.paused=!!meta?.job;}
  }
  async function stage(next,result,remove=[],extra={}) {
    await checkAppearance(api,result.body);
    next.job={body:result.body,renames:result.renames,remove};
    await local.set({syncState:next,...extra});
    meta=next;
    await finish();
  }

  async function accept({body,author,seq,seen}) {
    if (author===meta.device || seq<=(meta.seen[author]??0)) return;
    const next=clone(meta);
    const ack=seen[meta.device]??0;
    // Consecutive edits from the same peer can acknowledge the same local
    // revision. In that case the last received snapshot is our common base.
    const sameAck=next.ack?.[author]===ack;
    const common=sameAck ? next.bases?.[author]??next.base : next.history[ack]??next.base;
    // Never use an unseen device's empty cache as a deletion instruction.
    const linked=!!next.seen[author] || !!next.history[ack];
    if (!linked && body.deleted.some(id=>next.mapping[id])) return report('invalid');
    const ancestor=linked?common:blank();
    const result=combine(ancestor,next.view,body);
    const remove=result.body.deleted.filter(id=>!next.view.deleted.includes(id) && next.mapping[id]);
    const old=next.conflicts.filter(c=>c.author!==author);
    for (const conflict of result.conflicts) old.push({...conflict,author});
    next.conflicts=old;
    next.seen[author]=seq;
    next.base=body;
    // Keep the original three-way comparison for unresolved items. A newer
    // snapshot containing the same disputed edit is not a user decision.
    next.bases??={};
    next.bases[author]=result.conflicts.length ? ancestor : body;
    next.lastReceived=Date.now();
    // Bound the local history while keeping a base for offline peers.
    next.ack={...next.ack,[author]:ack};
    const floor=Math.min(...Object.values(next.ack));
    for (const revision of Object.keys(next.history)) if (+revision<floor) delete next.history[revision];
    await stage(next,result,remove);
  }

  async function receive({startup=false,retry=false}={}) {
    try {
      if (startup) {
        const {syncState,syncRecovery}=await local.get(['syncState','syncRecovery']);
        recovery=!!syncRecovery;
        if (syncState?.enabled) meta=initialize(clone(syncState));
      }
      if (!meta || !sync) return;
      const incoming=await inspect();
      if (incoming.status!=='ready') return report(incoming.status);
      const resume=status==='incompatible';
      if (meta.job && !startup && !retry && !resume) return;
      report('ready');
      if (meta.job) await finish();
      if (startup || resume || retry) await capture();
      for (const record of incoming.revisions) {
        await accept(record);
        if (status!=='ready') return;
      }
      await flush();
    } catch {
      if (status!=='incompatible') report('error');
    }
  }

  async function changed(removed) {
    if (!meta || locked()) return;
    try {
      await capture(removed);
      await flush();
    } catch {report('error');}
  }

  // Ignore our own publish notifications. A remote author owns distinct keys.
  api.storage.onChanged?.addListener((changes,area)=>{
    if (area!=='sync' || !meta) return;
    if (Object.keys(changes).some(k=>k.startsWith('sync.') &&
        k!=='sync.head.'+meta.device && !k.startsWith('sync.1.'+meta.device+'.')))
      queue(()=>receive());
  });

  async function preview(mode,choices) {
    if (meta || !['merge','download','upload'].includes(mode)) throw Error('Review the sync choice again.');
    const incoming=await inspect();
    if (incoming.status!=='ready') throw Error(message[incoming.status]);
    const revisions=incoming.revisions;
    // Prefer a revision that has already incorporated every other writer.
    const tip=revisions.find(r=>revisions.every(p=>p===r || r.seen[p.author]>=p.seq));
    if (revisions.length && !tip)
      throw Error('Both computers have outstanding changes. Resolve them on a connected computer and retry.');
    if (!tip && mode==='download') throw Error('No shared settings have arrived. Run Firefox Sync and try again.');
    const remote=tip?.body??blank();
    const matches=findMatches(model.settings,remote,choices);
    const device=crypto.randomUUID();
    const seen=Object.fromEntries(revisions.map(r=>[r.author,r.seq]));
    const next=initialize({enabled:true,device,seen,mapping:{...matches.mapping},base:remote});
    next.view=blank();
    const here=project(model.settings,next);
    const result=mode==='upload' || !tip ? {body:here,renames:[],conflicts:[]} :
      mode==='download' ? {body:remote,renames:[],conflicts:[]} : combine(blank(),here,remote);
    if (mode==='download') {
      next.mapping={...matches.mapping};
      next.unlinked=model.settings.containers.filter(c=>!c.missing &&
        !Object.values(next.mapping).includes(c.id)).map(c=>c.id);
    }
    next.conflicts=result.conflicts;
    next.pending=mode!=='download';
    if (!tip) next.base=clone(here);
    const missing=result.body.profiles.filter(n=>!here.profiles.some(p=>fold(p)===fold(n)));
    const token=crypto.randomUUID();
    review={token,revision:model.revision,mode,next,result,revisions,unresolved:matches.unresolved};
    return {token,mode,...matches,missing,local:here,incoming:tip?.body??null,
      proposed:result.body,conflicts:result.conflicts};
  }
  async function command(m) {
    if (m.op==='syncPreview') return preview(m.mode,m.mapping??{});
    if (m.op==='syncCancel') {
      if (review?.token===m.token) review=null;
      return {};
    }
    if (m.op==='syncDisable') {
      review=null;
      await local.set({syncState:{enabled:false}});
      meta=null;
      model.paused=false;
      report('off');
      return;
    }
    if (m.op==='syncRetry') {await receive({retry:true});return;}
    writable();
    if (m.op==='syncApply') {
      const current=review;
      review=null;
      if (!current || meta || current.token!==m.token || current.unresolved.length ||
          current.revision!==model.revision || !equal((await inspect()).revisions,current.revisions))
        throw Error('The review is incomplete or has changed. Preview again.');
      const syncRecovery={settings:model.settings,mapping:current.next.mapping,created:Date.now()};
      try {
        await stage(current.next,current.result,[],{syncRecovery});
        recovery=true;
        await flush();
      } catch {
        if (meta) report('error');
        throw Error('Setup did not finish. Check Sync and retry.');
      }
      return;
    }
    if (m.op==='syncResolve' && meta) {
      const conflict=meta.conflicts.find(c=>c.id===m.id);
      if (!conflict || !['local','remote'].includes(m.choice)) throw Error('Review the conflict again.');
      const result=resolveChoice(clone(meta.view),conflict,m.choice);
      const next=clone(meta);
      if (conflict.group==='container' && !conflict.local && m.choice==='remote')
        delete next.mapping[conflict.key];
      next.conflicts=next.conflicts.filter(c=>c.id!==m.id);
      next.pending=true;
      const remove=result.body.deleted.filter(id=>!meta.view.deleted.includes(id));
      await stage(next,result,remove);
      try {await flush();} catch {report('error');}
      return;
    }
    throw Error('Unknown sync action.');
  }
  return {summary,receive,command,changed,writable,locked};
}
