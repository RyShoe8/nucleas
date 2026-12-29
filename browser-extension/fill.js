/** Self-contained: Chrome serializes this function into an isolated content-script world. */
export function fillPrepared(packet,expiresAt=Date.now()+30*60*1000,sent=false,paused=false,aliases=[]) {
  if(expiresAt<=Date.now())return {filled:0,message:'This prepared entry has expired.'};
  if(location.origin!==new URL(packet.url).origin)return {filled:0,message:'The destination changed; no fields were filled.'};
  const prior=document.getElementById('nucleas-form-assistant');
  if(prior){prior.dispatchEvent(new CustomEvent('nucleas-refill'));return {filled:Number(prior.dataset.filled||0),message:'Refilled this step without replacing existing values.'};}
  const automatic=packet.execute===true;
  let generation=0;
  const listeners=new AbortController();
  const normalize=value=>String(value||'').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]/g,'');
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
  function editorFor(input) {
    if(input.tagName!=='TEXTAREA'||!input.id||input.getClientRects().length)return null;
    const frame=document.getElementById(input.id+'_ifr');
    if(frame?.tagName!=='IFRAME'||!frame.getClientRects().length||frame.closest('form')!==input.form)return null;
    const body=frame.contentDocument?.body;
    return body?.isContentEditable?body:null;
  }
  const visible=el=>!!(el.getClientRects().length && getComputedStyle(el).visibility!=='hidden' && !el.closest('[aria-hidden="true"],[inert]'));
  const listingForms=()=>[...document.forms].filter(form=>visible(form)&&!form.closest('nav,footer,aside,[role="search"]')&&
    form.querySelector('textarea:not([name*="captcha"]),input[type=url],input[name*="website"],input[name*="company"]'));
  const corrected=new WeakMap(),expected=new WeakMap(),destinations=new WeakMap();
  // Re-check the actual label and group as well as the value. Dependent
  // menus can repopulate with the same IDs and a different meaning.
  function observedValue(el){
    if(el.tagName!=='SELECT')return editorFor(el)?.innerText ?? (el.isContentEditable?el.innerText:el.value);
    const item=el.selectedOptions[0];
    return item && !item.matches(':disabled,[hidden]') && !item.closest('optgroup[hidden],optgroup[disabled]')
      ? JSON.stringify([item.value,item.label,item.closest('optgroup')?.label]) : null;
  }
  const alertOn=form=>[...form.querySelectorAll('[role=alert],.field-error,.error-message,.invalid-feedback')].some(el=>visible(el)&&el.innerText.trim());
  const loading=form=>form.matches('[aria-busy=true]')||[...form.querySelectorAll('[aria-busy=true],[role=progressbar]')].some(visible);
  function sameDestination(form){
    if(!form)return true;
    const signature=JSON.stringify([form.method,form.action,form.target]);
    if(!destinations.has(form))destinations.set(form,signature);
    return destinations.get(form)===signature && new URL(form.action,location.href).origin===location.origin;
  }
  function labelText(label){
    // A wrapping label's textContent includes every choice inside a select.
    const copy=label.cloneNode(true);
    for(const child of copy.querySelectorAll('input,textarea,select,button'))child.remove();
    return copy.textContent.trim();
  }
  function scan(){
    if(paused||!host.isConnected)return {...report};
    const missing=new Set();
    const forms=automatic&&!sent?listingForms():[];
    if(forms.length>1)missing.add('More than one listing form is visible. Choose the correct form.');
    for(const el of sent?[]:controls(document)){
      if(automatic && (forms.length!==1 || el.form!==forms[0]))continue;
      if(!el.isConnected)continue;
      if(!sameDestination(el.form)){missing.add('The form destination changed. Review this page.');continue;}
      if(edited.has(el))continue;
      if(changed.has(el)){
        const now=observedValue(el);
        if(expected.has(el) && expected.get(el)!==now)missing.add((el.name||'A field')+' — the site changed this value');
        continue;
      }
      const editor=editorFor(el);
      if((!editor&&!visible(el))||el.matches(':disabled')||el.readOnly)continue;
      if(el.tagName==='INPUT'&&!['text','email','url','tel','number','date','datetime-local','time','month','week'].includes(el.type))continue;
      const labelled=(el.getAttribute('aria-labelledby')||'').split(/\s+/).map(id=>el.getRootNode().getElementById?.(id)?.textContent||'').join(' ');
      const label=([...el.labels||[]].map(labelText).join(' ')||el.getAttribute('aria-label')||labelled||el.placeholder||el.name||el.id).trim().replace(/\s*\*\s*$/,'');
      if(/password|captcha|secret|token|one.time|verification|credit.card|card.number|cvv/i.test(label+' '+el.name))continue;
      const listingName=normalize(label)==='name'&&normalize(el.name)==='jobtitle'&&[...el.form?.querySelectorAll('button,input[type=submit]')||[]].some(button=>/\b(?:submit|add) (?:a )?(?:listing|community)\b/i.test(button.innerText||button.value));
      const candidates=corrected.has(el)?new Set([corrected.get(el)]):new Set([label,el.name,el.id,listingName?'companyname':''].filter(Boolean).flatMap(key=>source.get(canonical(key))||[]));
      const existing=el.isContentEditable?el.innerText:el.value;
      if(existing?.trim()||editor?.innerText.trim()){
        const placeholder=el.tagName==='SELECT'&&el.selectedIndex===0&&/^(?:select|choose|please select)/i.test(el.selectedOptions[0]?.textContent.trim()||'');
        if(!placeholder){if(!changed.has(el))preserved.add(el);continue;}
      }
      if(candidates.size!==1){if(el.required||candidates.size>1)missing.add(label||'Unlabelled required field');continue;}
      const value=[...candidates][0];
      if(el.multiple){if(el.required)missing.add(label+' — choose one or more options');continue;}
      if(el.getAttribute('role')==='combobox'||el.getAttribute('aria-autocomplete')||el.closest('.selectize-control,.ts-wrapper')){missing.add(label+' — choose a dropdown option');continue;}
      if(el.maxLength>0&&value.length>el.maxLength){missing.add(label+' — prepared text exceeds the character limit');continue;}
      try{
        let actual=value,approvedOption;
        if(el.tagName==='SELECT'){
          const options=[...el.options].filter(o=>!o.disabled&&!o.closest('optgroup[disabled],optgroup[hidden]')&&!o.hidden&&o.value&&
            (normalize(o.label||o.text)===normalize(value)||o.value===value||
              normalize([o.closest('optgroup')?.label,o.label||o.text].filter(Boolean).join(' » '))===normalize(value)));
          if(options.length===1 && /[$€£]\s*[1-9]|\b[1-9]\d*(?:\.\d+)?\s*(?:usd|eur|gbp)\b|\b(?:paid|upgrade|premium listing|featured listing|sponsored listing|recurring charge|express review)\b/i.test([options[0].closest('optgroup')?.label,options[0].label].join(' '))){missing.add(label+' — verify the free option');continue;}
          if(options.length!==1||[...el.options].filter(o=>o.value===options[0].value).length!==1){missing.add(label+' — no unique option');continue;}actual=options[0].value;
          approvedOption=JSON.stringify([actual,options[0].label,options[0].closest('optgroup')?.label]);
        }
        if(editor){
          editor.textContent=actual;
          editor.dispatchEvent(new editor.ownerDocument.defaultView.Event('input',{bubbles:true}));
          if(editor.innerText.trim()!==actual.trim()){missing.add(label+' — editor changed the text');continue;}
        }
        else if(el.isContentEditable)el.textContent=actual;
        else {const proto=el.ownerDocument.defaultView[el.tagName==='TEXTAREA'?'HTMLTextAreaElement':el.tagName==='SELECT'?'HTMLSelectElement':'HTMLInputElement'].prototype;Object.getOwnPropertyDescriptor(proto,'value').set.call(el,actual);}
        el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));
        if((editor?editor.innerText:el.isContentEditable?el.innerText:el.value)!==actual){missing.add(label+' — site did not retain this value');continue;}
        expected.set(el,approvedOption??actual);
        if(expected.get(el)!==observedValue(el))missing.add(label+' — the site changed this choice');
        if(!changed.has(el)){changed.add(el);report.filled++;}
      }catch{missing.add(label+' — needs manual entry');}
    }
    report.preserved=controls(document).filter(el=>preserved.has(el)).length;report.missing=[...missing].slice(0,40);host.dataset.filled=String(report.filled);
    summary.textContent=`${report.filled} fields filled · ${report.preserved} existing entries preserved`;
    list.replaceChildren(...report.missing.map(text=>{const li=document.createElement('li');li.textContent=text;return li;}));details.hidden=!report.missing.length;
    return {...report};
  }
  let timer;const observer=new MutationObserver(records=>{if(records.every(record=>record.target===host))return;clearTimeout(timer);timer=setTimeout(scan,350);});
  const editorLoaded=event=>{if(event.target.tagName==='IFRAME')scan();};
  document.addEventListener('load',editorLoaded,true);
  observer.observe(document.body,{subtree:true,childList:true});
  const stop=setTimeout(()=>observer.disconnect(),30_000);
  const dispose=()=>{listeners.abort();if(automatic)document.removeEventListener('click',manuallySent,true);document.removeEventListener('load',editorLoaded,true);clearTimeout(timer);clearTimeout(stop);clearTimeout(expiry);observer.disconnect();document.removeEventListener('input',rememberEdit,true);document.removeEventListener('change',rememberEdit,true);host.remove();};
  const expiry=setTimeout(dispose,Math.max(0,expiresAt-Date.now()));
  const cleanup=new MutationObserver(()=>{if(!host.isConnected){listeners.abort();cleanup.disconnect();}});
  cleanup.observe(document.documentElement,{childList:true});
  close.addEventListener('click',dispose);host.addEventListener('nucleas-forget',dispose);
  retry.addEventListener('click',scan);host.addEventListener('nucleas-refill',scan);
  if(automatic && document.hidden)paused=true;
  const initial=scan();
  if(!automatic)return initial;
  let working=false,finished=false,manualSubmit=false;
  const manuallySent=event=>{
    if(!event.isTrusted||sent||!host.isConnected)return;
    const submitter=event.target.closest?.('button,input[type=submit]');
    if(submitter?.form && /^(?:submit|publish|add listing)/i.test(label(submitter)))manualSubmit=true;
  };
  document.addEventListener('click',manuallySent,true);
  // If a person submits directly while we're waiting, never click again.
  document.addEventListener('submit',event=>{
    if(event.isTrusted && !working && host.isConnected && !sent){
      manualSubmit=true;
      retry.hidden=true;
      note.textContent='You submitted directly. Check the receipt and record it in Nucleas.';
    }
  },{capture:true,signal:listeners.signal});
  const step=async(event,route)=> (await chrome.runtime.sendMessage({type:'local-step',event,route}))?.ok;
  const label=el=>(el.innerText||el.value||'').replace(/^[\s\uE000-\uF8FF]+/,'').trim();
  const receipt=()=>[...document.querySelectorAll('h1,h2,h3,h4,h5,h6,[role=status],[role=alert],.success,.notice-success')].find(el=>
    visible(el)&&!el.closest('form')&&/^(?:check_circle_outline\s+)?(?:your )?(?:listing|submission|community|project|website) (?:has been |was |is )?(?:successfully )?(?:submitted|received|pending (?:approval|review))\b/i.test(label(el))&&
    !/\b(?:draft|failed|not submitted|error|if|unless)\b/i.test(label(el)));
  const pause=text=>{note.textContent=text;retry.hidden=false;retry.textContent=sent?'Check receipt':'Continue automation';};
  // A normal full-page transition also hides the document. Only carry a pause
  // into the next document when that transition was not initiated here.
  let advancingUntil=0, leaving=false, wasInterrupted=paused;
  // A user can map a non-standard label without exposing a credential or retyping the entry.
  const mapping=document.createElement('select');
  mapping.setAttribute('aria-label','Prepared value for the selected field');
  mapping.style.cssText='display:block;max-width:100%;padding:6px;margin:8px 0';
  mapping.add(new Option('Use a prepared field…',''));
  const choices=packet.fields.filter(f=>source.get(canonical(f.label))?.includes(f.value));
  choices.forEach((f,i)=>mapping.add(new Option(f.label+' · '+f.value.slice(0,48),String(i))));
  let focused=null;
  const offerMapping=el=>{
    focused=null;
    mapping.remove();
    if(!el?.matches?.('textarea,input[type=text],input:not([type]),input[type=url],input[type=email],select')||
       !el.form || el.disabled || el.readOnly || el.value || !el.getClientRects().length ||
       el.form.querySelector('input[type=password],input[autocomplete^=cc-]') ||
       !el.form.querySelector('textarea,input[type=url],input[name*="website"],input[name*="company"]') ||
       /captcha|token|secret|credit|payment|verification|code|password/i.test([el.name,el.id,el.autocomplete,el.labels?.[0]?.textContent].join(' ')))return;
    focused=el;
    mapping.value='';
    section.insertBefore(mapping,retry);
  };
  document.addEventListener('focusin',event=>{
    if(event.isTrusted && paused && !event.composedPath().includes(host))offerMapping(event.target);
  },{capture:true,signal:listeners.signal});
  mapping.addEventListener('change',event=>{
    if(!event.isTrusted || !paused || sent || !focused?.isConnected || focused.value || mapping.value==='')return;
    const value=choices[Number(mapping.value)]?.value;
    if(!value)return;
    corrected.set(focused,value);
    changed.delete(focused);
    edited.delete(focused);
    note.textContent='Mapping saved. Continue to fill, then review before sending.';
  });
  const takeOver=event=>{
    if(!event.isTrusted||finished||!host.isConnected||sent)return;
    if(event.composedPath().includes(host)&&event.key!=='Escape'&&event.currentTarget!==close)return;
    if(event.type==='visibilitychange'&&(!document.hidden||leaving))return;
    generation++;
    wasInterrupted=true;
    if(!paused)void chrome.runtime.sendMessage({type:'takeover',pause:true}).catch(()=>{});
    paused=true;
    pause('You have control. Make your changes here, then continue from this page.');
  };
  close.addEventListener('click',takeOver,{capture:true,signal:listeners.signal});
  window.addEventListener('pagehide',event=>{
    leaving=true;
    if(Date.now()>=advancingUntil)takeOver(event);
  },{signal:listeners.signal});
  window.addEventListener('pageshow',event=>{
    if(event.persisted){leaving=false;takeOver(event);}
  },{signal:listeners.signal});
  for(const type of ['pointerdown','keydown','input','visibilitychange'])
    document.addEventListener(type,takeOver,{capture:true,signal:listeners.signal});
  if(paused)pause('Automation paused. Review this tab before continuing.');
  // A SPA can leave Next in place while validating the previous step. Only a
  // new set of visible controls or a different action counts as progress.
  const buttonsFor=form=>[...form.querySelectorAll('button,input[type=submit]')].filter(el=>visible(el)&&
    /^(?:next(?: step)?|continue|preview(?: listing)?|review listing|(?:submit|add|publish|list)(?: (?:my |your |free )?(?:community|project|business|website|listing|product|site))?)$/i.test(label(el)));
  const viewKey=form=>JSON.stringify([form.action,form.method,
    [...form.elements].filter(visible).map(el=>[el.tagName,el.type,el.name,el.id,el.required]),
    buttonsFor(form).map(el=>[label(el),el.formAction,el.formMethod])]);
  let previousStep=null;
  async function waitForStep(current){
    const deadline=Math.min(expiresAt,Date.now()+8000);
    let last='',stableSince=0;
    while(Date.now()<deadline && generation===current && !paused && !sent && !leaving && host.isConnected){
      const forms=listingForms();
      if(receipt() || [...document.querySelectorAll('input[type=password]')].some(visible))break;
      if(forms.length===1){
        const form=forms[0],key=viewKey(form);
        if(alertOn(form)||!sameDestination(form))break;
        const ready=key!==previousStep && !loading(form) &&
          buttonsFor(form).some(el=>!el.matches(':disabled,[aria-disabled=true]'));
        if(ready){
          if(!last)scan();
          // Include selected values and menu sizes in the stability check.
          // They can change after a dependent field triggers a network request.
          const snapshot=JSON.stringify([key,[...form.elements].filter(visible).map(el=>[observedValue(el),el.checked,el.options?.length])]);
          if(snapshot!==last){last=snapshot;stableSince=Date.now();}
          else if(!report.missing.length && Date.now()-stableSince>=400)break;
        }else last='';
      }else if(forms.length>1 || (!previousStep && [...document.links].some(a=>visible(a)&&/^(add|submit|list) /i.test(label(a)))))break;
      await new Promise(resolve=>setTimeout(resolve,200));
    }
  }
  async function proceed(approved=false){
    if(paused||document.hidden||working||finished||manualSubmit||!host.isConnected||Date.now()>=expiresAt||location.origin!==new URL(packet.url).origin)return;
    const current=generation;
    const ownsTab=()=>current===generation&&!paused&&!document.hidden&&host.isConnected&&Date.now()<expiresAt;
    working=true;
    retry.hidden=true;
    try{
      if(!sent){
        if(!approved)await waitForStep(current);
        if(!ownsTab()||manualSubmit||leaving)return;
        scan();
      }
      const confirmation=receipt();
      if(sent){
        if(!confirmation)return pause('Waiting for a listing receipt. Check the account before retrying.');
        const pending=/approval|pending|moderation|once approved|for review/i.test(label(confirmation));
        if(!await step(pending?'pending':'received'))return pause('Receipt found. Check again to save it to Nucleas.');
        finished=true;
        summary.textContent=pending?'Submitted · awaiting approval':'Listing received';
        note.textContent='Saved in Nucleas.';
        return;
      }
      if(confirmation)return pause('An existing receipt is visible. Check the listing in your account.');
      if([...document.querySelectorAll('input[type=password]')].some(visible))
        return pause('Complete sign-in here, then continue.');
      const candidates=listingForms();
      if(candidates.length>1)return pause('More than one listing form matches. Choose the correct one.');
      const forms=candidates.filter(form=>
        [...form.elements].some(el=>changed.has(el)||el.value===packet.target));
      if(!forms.length){
        const links=[...document.links].filter(a=>visible(a)&&new URL(a.href).origin===location.origin&&
          /^(?:add|submit|list) (?:a |your |new )?(?:community|product|project|site|website|listing)$/i.test(label(a))&&
          !a.target&&!a.download&&a.href!==location.href);
        if(links.length===1&&!document.querySelector('input[type=password]')&&
          !/pending approval|edit listing|resume draft/i.test(document.body.innerText)){
          const href=links[0].href;
          if(!previousStep&&await step('advance','link:'+new URL(href).pathname)&&ownsTab()&&links[0].isConnected&&links[0].href===href&&!listingForms().length){advancingUntil=Date.now()+5000;location.assign(href);return;}
        }
        return pause('Sign in or open the listing form here, then continue.');
      }
      if(forms.length!==1)return pause('More than one listing form matches. Choose the correct one.');
      const form=forms[0];
      if(loading(form))return pause('The site is still loading. Continue once it finishes.');
      if(alertOn(form))return pause('The site flagged a problem. Check the message on the form before continuing.');
      const currentStep=viewKey(form);
      if(previousStep===currentStep)return pause('The site is still on this step. Check for a validation message. No click was repeated.');
      const buttons=buttonsFor(form).filter(el=>!el.matches(':disabled,[aria-disabled=true]'));
      if(buttons.length!==1)return pause('Choose the next step on this page.');
      const button=buttons[0];
      const advance=/^(?:next|continue|preview|review)/i.test(label(button));
      const action=new URL(button.hasAttribute('formaction')?button.formAction:form.action);
      const method=button.hasAttribute('formmethod')?button.formMethod:form.method;
      const unsafe=()=>action.origin!==location.origin||form.target&&form.target!=='_self'||button.formTarget||
        form.querySelector('input[type=password],input[autocomplete^=cc-]')||
        /\b(?:payment|checkout|billing|credit card|purchase|subscribe|consent|agree|terms of (?:use|service)|paid listing|sponsor)\b|[$€£]\s*[1-9]/i.test(form.innerText+' '+action.pathname);
      if(!sameDestination(form))return pause('The form destination changed. Review this page before continuing.');
      if(unsafe())return pause('Review pricing, terms or account requirements on the site.');
      if(report.missing.length)return pause('Check the unresolved fields before continuing.');
      // A JavaScript Next button may hide required fields until the next step.
      // A real form submission must always pass validation for the entire form.
      const valid=()=>advance&&button.type==='button'
        ? [...form.elements].every(el=>!visible(el)||!el.willValidate||el.validity.valid)
        : form.checkValidity();
      if(!valid()||form.querySelector('[aria-invalid=true]')||[...form.querySelectorAll('[aria-required=true]')].some(el=>visible(el)&&!(el.value||el.innerText.trim())))return pause('Complete the highlighted fields, then continue.');
      if(!approved&&[...form.querySelectorAll('iframe[src*="captcha"],.g-recaptcha,.h-captcha,.cf-turnstile')].some(visible))
        return pause('Complete the security check here, then continue.');
      if(!approved && [...form.elements].some(el=>edited.has(el)||preserved.has(el)))
        return pause('Review the existing values, then continue.');
      const route=action.pathname+'|'+label(button)+'|'+[...form.elements].map(el=>el.name).join(',');
      if(!advance){
        if(method!=='post'||!/\bfree (?:listing|directory|submission|plan)|submit (?:for )?free\b/i.test(form.innerText))
          return pause('Confirm the free submission on this site and finish manually.');
        if(![...form.elements].some(el=>(el.type==='url'||canonical(el.name)==='website') &&
          (visible(el)||previousStep!==null)&&!el.matches(':disabled')&&el.value===packet.target&&changed.has(el)&&expected.get(el)===packet.target))
          return pause('Check the company website before submitting manually.');
        if((packet.review||wasInterrupted)&&!approved)return pause('Review the completed form. Continue automation to send once.');
      }
      const fingerprint=()=>JSON.stringify([location.href,form.action,form.method,button.formAction,button.formMethod,label(button),form.innerText,
        [...form.elements].map(el=>[el.name,observedValue(el),el.checked])]);
      const before=fingerprint();
      const stillValid=()=>ownsTab()&&button.isConnected&&visible(button)&&!button.matches(':disabled,[aria-disabled=true]')&&
        listingForms().length===1 && !alertOn(form) && !loading(form) && viewKey(form)===currentStep && before===fingerprint()&&!unsafe()&&valid()&&!manualSubmit;
      if(!await step(advance?'advance':'reserve',route))return pause('This step was already attempted or changed. Check Nucleas.');
      sent=!advance;
      if(!stillValid() || Date.now()>=expiresAt)
        return pause('The form changed. Check the current step before continuing.');
      note.textContent=advance?'Opening the next step…':'Waiting for the directory receipt…';
      if(advance){previousStep=currentStep;advancingUntil=Date.now()+8000;}
      button.click();
      if(sent){
        const watch=new MutationObserver(()=>{
          if(!host.isConnected||finished){watch.disconnect();return;}
          if(receipt()){watch.disconnect();void proceed();}
        });
        watch.observe(document.body,{childList:true,subtree:true,characterData:true});
        setTimeout(()=>watch.disconnect(),30_000);
      }
      setTimeout(()=>void proceed(),sent?1500:200);
    }catch{pause('The browser could not verify this step. Check Nucleas before continuing.');}
    finally{working=false;}
  }
  retry.addEventListener('click',async event=>{
    if(!event.isTrusted||working||document.hidden)return;
    const wasPaused=paused, current=generation;
    if(paused){
      const response=await chrome.runtime.sendMessage({type:'takeover',pause:false}).catch(()=>null);
      if(!response?.ok||current!==generation)return;
      paused=false;
      mapping.remove();focused=null;
    }
    if(!sent&&!wasPaused)void chrome.runtime.sendMessage({type:'assisted'}).catch(()=>{});
    // Returning control never doubles as approval of a final send.
    void proceed(!wasPaused);
  });
  setTimeout(()=>void proceed(),800);
  return initial;
}
