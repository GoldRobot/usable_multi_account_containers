import {el,div,row,strong,note,button,field,check,select,call,status} from './common.js';
import {named,destination} from './model.js';

const details=(label,value)=>el('details',{},el('summary',{},label),
  el('pre',{},JSON.stringify(value,null,2)));
const titles={ready:'Sharing enabled',incompatible:'Sync paused',error:'Sync needs attention',
  conflict:'Changes need your decision',invalid:'Invalid incoming data',incomplete:'Waiting for data'};

function describe(item,settings,mapping) {
  if (item===null) return 'Removed';
  if (typeof item==='boolean') return item?'On':'Off';
  if (typeof item==='string') return item;
  if (item.host) {
    const target=settings.containers.find(c=>c.id===mapping?.[item.target]);
    return [item.host,item.mode,item.enabled?'Enabled':'Disabled',target?.name??
      (item.target==='firefox-default'?'No Container':item.target)].filter(Boolean).join(' · ');
  }
  return item.to??item.name??JSON.stringify(item);
}

export function syncPanel(state,change) {
  const {sync,settings}=state;
  const panel=div('stack',el('h1',{},'Firefox Sync'),
    note('Use the same Mozilla account with Add-ons sync enabled on both computers. You can run Sync Now in Firefox settings.'));
  const control=check('enabled','Sync settings with Firefox',sync.enabled,{id:'sync-enabled'});
  const notice=div('warning','Deleting a linked container on either device automatically closes its tabs on the other computer. Unsaved work, cookies, site data and Firefox assignments for that container are lost.');
  const summary=div('card stack',control,
    note('Share site names and rules, the default for new rules, containers, restrictions, proxy profile names and links, and both tab preferences. Proxy addresses and logins stay on this computer. Firefox site assignments stay local.'));
  panel.append(summary,notice);
  const setup=div('card stack');
  panel.append(setup);
  const toggle=control.querySelector('input');
  let token=null;
  toggle.onchange=async()=>{
    if (sync.enabled) {
      toggle.checked=true;
      await change('syncDisable',{},'Sync disabled here. Both copies are retained.');
    } else {
      setup.hidden=!toggle.checked;
      if (!toggle.checked) {
        if (token) await call('syncCancel',{token}).catch(()=>{});
        choose();
      }
    }
  };
  if (sync.enabled) {
    setup.append(strong(titles[sync.status]??'Sync status'),
      note('A local save does not confirm delivery. Firefox controls when the other computer receives it.'),
      note(sync.lastReceived?'Last received here · '+new Date(sync.lastReceived).toLocaleString():
        'Waiting for the next change from another device.'));
    if (sync.pendingDeletions.length)
      setup.append(div('blocked','Pending container removal. Check for tabs Firefox could not close.'));
    setup.append(row(button('Check local sync data',()=>change('syncRetry',{},'Checked the Firefox sync cache.'))));
    for (const c of sync.conflicts) {
      const resolve=choice=>change('syncResolve',{id:c.id,choice},'Decision saved.');
      const isDefault=c.group==='preference' && c.key==='assignmentDefault';
      const text=value=>isDefault ? (value ? destination(settings,sync.mapping[value]) : 'None') :
        describe(value,settings,sync.mapping);
      const target=isDefault?'Default for new rules':c.group==='containerField'?c.key.split('/')[1]:c.group;
      panel.append(div('card stack',strong('Choose a version · '+target),
        div('detail','This computer · '+text(c.local)),
        div('detail','Incoming · '+text(c.remote)),
        details('Compare values',{local:c.local,incoming:c.remote}),
        c.group==='profile'?note('For a name collision, rename the other local profile first to preserve its login.'):null,
        row(button('Keep local',()=>resolve('local')),button('Use incoming',()=>resolve('remote'),
          c.group==='container' && c.remote===null?'danger-fill':'primary'))));
    }
    return panel;
  }

  setup.hidden=true;
  const mode=select('mode',[['merge','Merge both configurations'],['download','Download to this computer'],
    ['upload','Upload from this computer']]);
  const review=div('stack');
  function choose() {
    token=null;
    review.replaceChildren();
    setup.replaceChildren(strong('Set up this computer'),field('First connection',mode),
      note('Merge keeps independent edits. Download replaces local shared settings. Upload replaces the shared configuration for other devices. Unrelated Firefox containers stay on this computer.'),
      note('On a second computer, use Sync Now first and check the incoming data before confirming.'),
      row(button('Preview changes',()=>preview(), 'primary',{id:'sync-preview'})),review);
  }
  mode.onchange=choose;
  async function preview(mapping={}) {
    try {
      const selected=mode.value;
      const p=await call('syncPreview',{mode:selected,mapping});
      if (mode.value!==selected || !toggle.checked) return;
      token=p.token;
      const links={...mapping,...p.mapping};
      const controls=[];
      for (const c of p.incoming?.containers??[]) {
        const input=select('mapping',[['','Choose a match'],['create','Create a new container'],...named(settings)],
          links[c.id]??(p.create.includes(c.id)?'create':''));
        input.onchange=()=>{
          links[c.id]=input.value;
          preview(links);
        };
        controls.push(field(c.name,input));
      }
      const apply=button('Confirm and enable',()=>change('syncApply',{token},'Sync enabled on this computer.'),
        'primary',{id:'sync-apply',disabled:!!p.unresolved.length});
      const cancel=button('Cancel',async()=>{
        await call('syncCancel',{token}).catch(()=>{});
        toggle.checked=false;
        setup.hidden=true;
        choose();
      });
      const incoming=p.incoming;
      const counts=v=>v.assignments.length+' assignments, '+v.inheritance.length+' inheritance rules, '+
        v.containers.length+' containers · Default for new rules · '+
        (v.containers.find(c=>c.id===v.assignmentDefault)?.name??'None');
      review.replaceChildren(strong('Review changes'),
        note('Local · '+counts(p.local)),note(incoming?'Incoming · '+counts(incoming):'No incoming configuration in Firefox yet.'),
        note('Result · '+counts(p.proposed)),details('Local settings to share',p.local),
        incoming?details('Incoming settings',incoming):null,details('Result after setup',p.proposed),
        p.missing.length?div('warning','These proxies will be blocked until configured here · '+p.missing.join(', ')):null,
        p.conflicts.length?details('Conflicts to resolve after setup ('+p.conflicts.length+')',p.conflicts):null,
        controls.length && selected!=='upload'?strong('Match incoming containers on this computer'):null,
        ...controls,
        p.unresolved.length?div('warning','Select a distinct local container for each ambiguous name.'):null,
        note('A local settings recovery copy is saved before joining. It cannot restore site data or closed tabs.'),
        row(cancel,apply));
    } catch (e) {review.replaceChildren();status(e.message,true);}
  }
  choose();
  return panel;
}
