/** Self-contained: Chrome serializes this function into an isolated content-script world. */
export function fillPrepared(packet,expiresAt=Date.now()+30*60*1000) {
  if(expiresAt<=Date.now())return {filled:0,message:'This prepared entry has expired.'};
  if(location.origin!==new URL(packet.url).origin)return {filled:0,message:'The destination changed; no fields were filled.'};
  const prior=document.getElementById('nucleas-form-assistant');
  if(prior){prior.dispatchEvent(new CustomEvent('nucleas-refill'));return {filled:Number(prior.dataset.filled||0),message:'Refilled this step without replacing existing values.'};}
  const normalize=value=>String(value||'').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]/g,'');
  const aliases=[['companyname','businessname','productname','softwarename','communityname','websitename','companywebsitename','productsoftwarename'],['website','websiteurl','websitelink','websiteurlrequired','companywebsite','companyurl','url'],['email','emailaddress','youremail','contactemail','contactemailaddress'],['description','companydescription','businessdescription','listingdescription','communitydescription','productdescription'],['tagline','shortdescription','shortdescriptor'],['category','primarycategory','suggestedprimarycategory'],['yourname','contactname','fullname']];
  const canonical=value=>{const n=normalize(value);return aliases.find(group=>group.includes(n))?.[0]??n;};
  const source=new Map();
  for(const field of packet.fields){
    if(!field.value||/password|secret|token|verification code/i.test(field.label)||/^\(?required|^\[needs|not provided|^choose (?:closest|an? )|^upload /i.test(field.value))continue;
    const key=canonical(field.label),values=source.get(key)||[];if(!values.includes(field.value))values.push(field.value);source.set(key,values);
  }
  const report={filled:0,preserved:0,missing:[]};
  const changed=new WeakSet(),preserved=new WeakSet(),edited=new WeakSet();
  const rememberEdit=event=>{if(event.isTrusted)edited.add(event.composedPath()[0]);};
  document.addEventListener('input',rememberEdit,true);document.addEventListener('change',rememberEdit,true);
  const host=document.createElement('div');host.id='nucleas-form-assistant';
  host.style.cssText='position:fixed;right:16px;bottom:16px;z-index:2147483647;max-width:calc(100vw - 32px);';
  const shadow=host.attachShadow({mode:'closed'});
  const style=document.createElement('style');style.textContent=':host{all:initial}section{box-sizing:border-box;width:320px;max-width:calc(100vw - 32px);padding:16px;border:1px solid #416259;border-radius:16px;background:#10221e;color:#f0fff8;box-shadow:0 12px 40px #0005;font:14px/1.5 system-ui}header{display:flex;justify-content:space-between;align-items:center}strong{font-size:15px}p{margin:10px 0;color:#d5e8df}button{font:inherit;border:1px solid #527767;border-radius:9px;padding:7px 12px;cursor:pointer;background:#204537;color:white}button:hover{background:#32654f}small{color:#afc9bb}details{margin:8px 0}ul{max-height:160px;overflow:auto;padding-left:20px}';shadow.append(style);
  const section=document.createElement('section'),header=document.createElement('header'),title=document.createElement('strong'),close=document.createElement('button'),summary=document.createElement('p'),note=document.createElement('small'),retry=document.createElement('button'),details=document.createElement('details'),heading=document.createElement('summary'),list=document.createElement('ul');
  title.textContent='Nucleas · '+packet.title;close.textContent='×';close.setAttribute('aria-label','Close form assistant');header.append(title,close);heading.textContent='Fields to check';details.append(heading,list);retry.textContent='Fill this step';note.textContent='Review the fields, then submit on this website. Existing entries, passwords and consent choices stay untouched.';section.append(header,summary,details,retry,document.createElement('br'),note);shadow.append(section);document.documentElement.append(host);
  function controls(root){
    const own=[...root.querySelectorAll('input,textarea,select,[contenteditable="true"]')];
    for(const el of root.querySelectorAll('*'))if(el.shadowRoot)own.push(...controls(el.shadowRoot));
    return own;
  }
  function scan(){
    const missing=new Set();
    for(const el of controls(document)){
      if(edited.has(el)||changed.has(el))continue;
      if(!el.getClientRects().length||getComputedStyle(el).visibility==='hidden'||el.disabled||el.readOnly||el.closest('[aria-hidden="true"]'))continue;
      if(el.tagName==='INPUT'&&!['text','email','url','tel','number','date','datetime-local','time','month','week'].includes(el.type))continue;
      const labelled=(el.getAttribute('aria-labelledby')||'').split(/\s+/).map(id=>el.getRootNode().getElementById?.(id)?.textContent||'').join(' ');
      const label=([...el.labels||[]].map(l=>l.textContent).join(' ')||el.getAttribute('aria-label')||labelled||el.placeholder||el.name||el.id).trim().replace(/\s*\*\s*$/,'');
      if(/password|captcha|secret|token|one.time|verification|credit.card|card.number|cvv/i.test(label+' '+el.name))continue;
      const candidates=new Set([label,el.name,el.id].filter(Boolean).flatMap(key=>source.get(canonical(key))||[]));
      if(candidates.size!==1){if(el.required||candidates.size>1)missing.add(label||'Unlabelled required field');continue;}
      const value=[...candidates][0];
      const existing=el.isContentEditable?el.innerText:el.value;
      if(existing?.trim()){
        const placeholder=el.tagName==='SELECT'&&el.selectedIndex===0&&/^(?:select|choose|please select)/i.test(el.selectedOptions[0]?.textContent.trim()||'');
        if(!placeholder){if(!changed.has(el))preserved.add(el);continue;}
      }
      if(el.getAttribute('role')==='combobox'||el.getAttribute('aria-autocomplete')||el.closest('.selectize-control,.ts-wrapper')){missing.add(label+' — choose a dropdown option');continue;}
      if(el.maxLength>0&&value.length>el.maxLength){missing.add(label+' — prepared text exceeds the character limit');continue;}
      try{
        let actual=value;
        if(el.tagName==='SELECT'){
          const options=[...el.options].filter(o=>!o.disabled&&(normalize(o.text)===normalize(value)||o.value===value));
          if(options.length!==1){missing.add(label+' — no unique option');continue;}actual=options[0].value;
        }
        if(el.isContentEditable)el.textContent=actual;
        else {const proto=el.ownerDocument.defaultView[el.tagName==='TEXTAREA'?'HTMLTextAreaElement':el.tagName==='SELECT'?'HTMLSelectElement':'HTMLInputElement'].prototype;Object.getOwnPropertyDescriptor(proto,'value').set.call(el,actual);}
        el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));
        if((el.isContentEditable?el.innerText:el.value)!==actual){missing.add(label+' — site did not retain this value');continue;}
        if(!changed.has(el)){changed.add(el);report.filled++;}
      }catch{missing.add(label+' — needs manual entry');}
    }
    report.preserved=controls(document).filter(el=>preserved.has(el)).length;report.missing=[...missing].slice(0,40);host.dataset.filled=String(report.filled);
    summary.textContent=`${report.filled} fields filled · ${report.preserved} existing entries preserved`;
    list.replaceChildren(...report.missing.map(text=>{const li=document.createElement('li');li.textContent=text;return li;}));details.hidden=!report.missing.length;
    return {...report};
  }
  let timer;const observer=new MutationObserver(records=>{if(records.every(record=>record.target===host))return;clearTimeout(timer);timer=setTimeout(scan,350);});
  observer.observe(document.body,{subtree:true,childList:true});
  const stop=setTimeout(()=>observer.disconnect(),30_000);
  const dispose=()=>{clearTimeout(timer);clearTimeout(stop);clearTimeout(expiry);observer.disconnect();document.removeEventListener('input',rememberEdit,true);document.removeEventListener('change',rememberEdit,true);host.remove();};
  const expiry=setTimeout(dispose,Math.max(0,expiresAt-Date.now()));
  close.addEventListener('click',dispose);host.addEventListener('nucleas-forget',dispose);
  retry.addEventListener('click',scan);host.addEventListener('nucleas-refill',scan);
  return scan();
}
