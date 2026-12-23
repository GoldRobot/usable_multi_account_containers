import {$,button,call,div,note,strong,status} from './ui/common.js';
const key=location.hash.slice(1);
let submitted=false;
async function choose(target) {
  if (submitted) return;
  submitted=true;
  try { await call('choose',{key,target}); }
  catch (e) { if (target) { status(e.message,true); submitted=false; return; } }
  const tab=await browser.tabs.getCurrent();
  await browser.tabs.remove(tab.id);
}
$('#cancel').onclick=()=>choose(null);
call('choices',{key}).then(({url,routes})=>{
  $('#url').textContent=url;
  for (const r of routes) $('#choices').append(div('card',strong(r.name),note(r.reason),note(r.network),
    r.blocked?div('blocked',r.blocked):button('Continue in '+r.name,()=>choose(r.target))));
}).catch(e=>status(e.message,true));
