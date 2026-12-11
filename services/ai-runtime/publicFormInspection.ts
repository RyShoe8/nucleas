/** Framework flash banners frequently live outside <main> and the form. */
const NOTICE_SELECTOR = '[role="alert"],.alert-danger,.alert-error,.alert-warning,.flash-alert,.flash-error,.flash-warning,.error-message,.invalid-feedback,.field-error,#error_explanation,.notice,.flash,.flash-message';
/** Inspect human-completed challenge state only; never read or return response tokens. */
const CHALLENGE_PENDING = String.raw`(() => {
  const visible = el => [...el.getClientRects()].some(r=>r.width>1&&r.height>1) && getComputedStyle(el).visibility!=='hidden';
  const widgets=[...document.querySelectorAll('.g-recaptcha,.h-captcha,.cf-turnstile')].filter(visible);
  const completed = el => {
    const form=el.closest('form');
    const scope=form || (widgets.length===1?document:el);
    if(form && widgets.filter(w=>w.closest('form')===form).length>1)return false;
    return [...scope.querySelectorAll('[name="g-recaptcha-response"],[name="h-captcha-response"],[name="cf-turnstile-response"]')].some(field=>!!field.value?.trim());
  };
  if(widgets.some(widget=>!completed(widget)))return true;
  return [...document.querySelectorAll('iframe[src*="captcha"],iframe[src*="challenges.cloudflare"]')].some(frame=>{
    if(!visible(frame)||frame.closest('.grecaptcha-badge'))return false;
    // An open challenge remains a blocker even if an earlier response exists.
    if(/bframe|challenge/i.test(frame.getAttribute('src')||''))return true;
    return !completed(frame);
  });
})()`;
/** Bounded public DOM evidence. Never returns cookies, hidden values or typed passwords. */
export const PAGE_EVIDENCE_SCRIPT = String.raw`(() => {
  const visible = el => !!el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
  const clean = text => String(text || '').replace(/\s+/g, ' ').trim();
  const headings = [...document.querySelectorAll('h1,h2,h3')].filter(visible).map(el => clean(el.textContent).slice(0,180)).slice(0,8);
  const alerts = [...new Set([...document.querySelectorAll(${JSON.stringify(NOTICE_SELECTOR)})].filter(visible).map(el => clean(el.innerText).slice(0,300)).filter(Boolean))].slice(0,6);
  const blockers = [];
  if ([...document.querySelectorAll('input[type="password"]')].some(visible) || headings.some(t => /^(?:sign in|log in|create (?:an? )?account)/i.test(t))) blockers.push('The page requires sign-in or account creation.');
  if (${CHALLENGE_PENDING} || /just a moment|security verification|verify you are human/i.test([document.title,...headings].join(' '))) blockers.push('The page is showing a CAPTCHA or security challenge.');
  return {title:clean(document.title).slice(0,200),headings,alerts,blockers};
})()`;

export const ACCOUNT_EVIDENCE_SCRIPT = String.raw`(() => {
 const visible=el=>!!el.getClientRects().length&&getComputedStyle(el).visibility!=='hidden';
 const clean=text=>String(text||'').replace(/\s+/g,' ').trim();
 const messages=[...document.querySelectorAll(${JSON.stringify('h1,h2,h3,[role="status"],main p,form p,' + NOTICE_SELECTOR)})].filter(visible).map(el=>clean(el.innerText));
 const message=messages.join(' ').slice(0,12000);
 const links=[...document.querySelectorAll('a[href]')].filter(visible).filter(el=>/^(?:sign ?up|register|create (?:an? )?account|sign ?in|log ?in|join (?:now|free))(?:\s+here)?$/i.test(clean(el.innerText))).flatMap(el=>{try{const url=new URL(el.href);return url.origin===location.origin?[{label:clean(el.innerText).slice(0,100),url:url.href}]:[];}catch{return [];}}).slice(0,8);
 const signedIn=[...document.querySelectorAll('a,button,input[type="submit"]')].some(el=>visible(el)&&/^(?:sign ?out|log ?out)$/i.test(clean(el.innerText||el.value)));
 const requirement=messages.find(text=>/\b(?:register|sign ?up|sign ?in|log ?in|create (?:an? )?account)\b.{0,80}\b(?:to|before|in order to)\b.{0,60}\b(?:submit|continue|proceed|add|list|complete)\b/i.test(text))?.slice(0,300);
 const emailVerified=/(?:your )?(?:email(?: address)?|account)\s+(?:(?:has been|is|was)\s+)?(?:successfully\s+)?(?:verified|confirmed|activated)\b/i.test(message)&&!/(?:not|isn't|wasn't)\s+(?:yet\s+)?(?:verified|confirmed|activated)/i.test(message);
 const verificationPending=!emailVerified&&(/(?:check|sent (?:to|an?|you)|verify|confirm).{0,60}(?:e-?mail|inbox)|(?:verification|confirmation|activation).{0,30}(?:link|code|e-?mail)/i.test(message));
 return {links,signedIn,emailVerified,verificationPending,required:!signedIn&&!!requirement,...(requirement?{requirement}:{})};
})()`;

export const PUBLIC_FORMS_SCRIPT = String.raw`(() => {
 const inFlow = false;
 const visible = el => !!el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
 const clean = text => String(text || '').replace(/\s+/g, ' ').trim();
 document.querySelectorAll('[data-nucleas-public-option]').forEach(el=>el.removeAttribute('data-nucleas-public-option'));
 const heading = clean([...document.querySelectorAll('h1,h2')].map(el => el.textContent).join(' '));
 const captcha = ${CHALLENGE_PENDING};
 const forward = /^(?:next(?: step)?|(?:save and )?continue(?: to (?:details|review|preview|next step))?|review(?: listing|submission)?|preview(?: listing|submission)?)\s*[→>»]*$/i;
 // Picker wrappers sit around the input. Bootstrap's form-control/custom-control end in "-control"
 // too but mark plain fields, so skip those (and the field itself) when matching the generic pattern.
 const pickerWrapper = '.selectize-control,.ts-wrapper,.react-select__control,[class$="-control"]';
 const plainControl = node => !node.matches('.selectize-control,.ts-wrapper,.react-select__control') && /(?:^|\s)(?:form|custom)-control$/.test(String(node.className||'').trim());
 const widgetFor = el => {
  let wrapper = el.parentElement?.closest(pickerWrapper);
  while (wrapper && plainControl(wrapper)) wrapper = wrapper.parentElement?.closest(pickerWrapper);
  return wrapper || el.closest('[role="combobox"]');
 };
 // Picker accessibility logs announce focus/selection. Preserve raw text for policy checks,
 // but do not compare these off-screen logs as if they were permanent form instructions.
 const pickerAnnouncement = el => {
  if(el.matches('[role="alert"],[aria-live="assertive"]') || el.querySelector('a,button,input,select,textarea,[role="alert"],[aria-live="assertive"]'))return false;
  const style=getComputedStyle(el),rect=el.getBoundingClientRect();
  const clipped=(style.position==='absolute'||style.position==='fixed') && rect.width<=2 && rect.height<=2 && (style.overflow==='hidden'||style.clip!=='auto'||style.clipPath!=='none');
  if(!clipped)return false;
  let parent=el.parentElement;
  for(let i=0;i<2&&parent&&!['FORM','BODY','MAIN'].includes(parent.tagName);i++,parent=parent.parentElement){
   const pickers=parent.querySelectorAll('[role="combobox"]');
   const inputs=[...parent.querySelectorAll('input,textarea,select')].filter(input=>input.type!=='hidden');
   if(pickers.length===1&&inputs.length===1&&inputs[0]===pickers[0])return true;
  }
  return false;
 };
 const instructions = form => {
  const excluded=[...form.querySelectorAll('[aria-live],[role="log"],[id$="-live-region"]')].filter(pickerAnnouncement);
  const walker=document.createTreeWalker(form,NodeFilter.SHOW_TEXT),range=document.createRange(),parts=[];
  let node;
  while((node=walker.nextNode())){
   const parent=node.parentElement;
   if(!parent||parent.closest('script,style,noscript,template')||getComputedStyle(parent).visibility==='hidden'||excluded.some(region=>region.contains(node)))continue;
   range.selectNodeContents(node);if(!range.getClientRects().length)continue;
   const value=clean(node.textContent);if(value)parts.push(value);
  }
  return clean(parts.join(' ')).slice(0,16000);
 };
 const radioQuestion = el => {
  const legend = el.closest('fieldset')?.querySelector('legend')?.textContent;
  if (legend) return clean(legend).slice(0,200);
  const group = el.name ? [...(el.form||document).querySelectorAll('input[type="radio"]')].filter(r=>r.name===el.name) : [el];
  let box = el.parentElement;
  for (let i=0;i<6 && box && box.tagName!=='FORM';i++,box=box.parentElement) {
   if (group.length>1 && !group.every(r=>box.contains(r))) continue;
   let text = box.innerText || '';
   for (const r of group) for (const l of r.labels||[]) text = text.replace(l.innerText,' ');
   text = clean(text);
   if (text) return text.slice(0,200);
  }
  return '';
 };
 const labelFor = el => {
  let parent=el.parentElement, nearby='';
  for(let i=0;i<8 && parent && parent.tagName!=='FORM';i++,parent=parent.parentElement) { const labels=parent.querySelectorAll('label'); if(labels.length===1){nearby=labels[0].textContent;break;} }
  const described=(el.getAttribute('aria-describedby')||'').split(/\s+/).map(id=>document.getElementById(id)?.textContent||'').join(' ');
  const label=clean([...(el.labels||[])].map(l=>l.textContent).join(' ') || el.getAttribute('aria-label') || nearby || el.getAttribute('data-nucleas-field-label') || el.placeholder || described || el.name || el.id).slice(0,200);
  if(label)el.setAttribute('data-nucleas-field-label',label);
  return label;
 };
 const endpoint=document.querySelector('script[data-update-uri]')?.getAttribute('data-update-uri');
 const reactive=[...document.querySelectorAll('[wire\\:id]')].filter(el=>!el.closest('form')&&!el.querySelector('form')&&el.querySelector('input,textarea,select,button'));
 return [...document.forms,...reactive].flatMap((form,index) => {
  const componentId=form.getAttribute('wire:id');
  let action=form.action,method=form.method;
  if(componentId){if(!endpoint)return [];try{action=new URL(endpoint,location.href).href;if(new URL(action).origin!==location.origin)return [];}catch{return [];}method='post';}
  const elements=form.elements?[...form.elements]:[...form.querySelectorAll('input,textarea,select,button')];
  const text = heading + ' ' + clean(form.innerText).slice(0,16000);
  const purpose = clean([form.id,form.name,form.getAttribute('aria-label')].join(' '));
  // A product form may advertise newsletter promotion. That does not make it a newsletter signup.
  const listingFields = !!form.querySelector('textarea,input[type="url"],input[name*="website"],input[name*="company"],input[name*="product"],input[name*="tagline"]');
  if(form.closest('footer,nav,aside,[role="search"]') || /newsletter|mailing.?list|site.?search/i.test(purpose) && !listingFields) return [];
  if(!listingFields && /\b(?:newsletter|mailing list|site search)\b/i.test(form.innerText)) return [];
  if(!visible(form) || !inFlow && !/\b(?:add|submit|suggest|create)\b.{0,50}\b(?:site|website|listing|resource|business|product|service)\b|\bdirectory\s+(?:listing|submission)\b/i.test(text)) return [];
  form.setAttribute('data-nucleas-public-form',String(index));
  form.querySelectorAll('[data-nucleas-public-field],[data-nucleas-public-submit]').forEach(el=>{el.removeAttribute('data-nucleas-public-field');el.removeAttribute('data-nucleas-public-submit');});
  const root = '[data-nucleas-public-form="'+index+'"]';
  const editable=[...form.querySelectorAll('[contenteditable="true"],[role="textbox"][contenteditable]')].filter(el=>el.isContentEditable&&!el.parentElement?.closest('[contenteditable="true"]'));
  const controls = [...elements,...editable].filter(el=>(/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)||el.isContentEditable) && !el.disabled && !['hidden','submit','button','reset','image'].includes(el.type) && (visible(el) || ['checkbox','radio'].includes(el.type) && [...(el.labels||[])].some(visible)));
  const fields = controls.slice(0,40).map((el,n)=>{
   el.setAttribute('data-nucleas-public-field',String(n));
   const binding=[...el.attributes].find(a=>/^wire:model(?:\.|$)/.test(a.name))?.value;
   const reactivePicker=componentId && /search/i.test(binding||'') && /categor|tags?|industr|competitor/i.test(labelFor(el));
   const widget = widgetFor(el) || (reactivePicker?el.parentElement?.parentElement:null);
   const dropdownId = el.getAttribute('aria-controls') || el.getAttribute('aria-owns');
   const dropdown = dropdownId ? document.getElementById(dropdownId) : widget?.querySelector('.selectize-dropdown,.ts-dropdown,[role="listbox"]');
   const options = el.tagName === 'SELECT' ? [...el.options].filter(o=>!o.disabled).slice(0,80).map(o=>({value:o.value,label:clean(o.text)}))
    : widget || dropdown ? [...(dropdown||widget).querySelectorAll('[role="option"],[data-selectable][data-value],button['+CSS.escape('wire:click')+']')].filter(o=>visible(o)&&o.getAttribute('aria-disabled')!=='true'&&!o.disabled).slice(0,30).map((o,i)=>{ const call=o.getAttribute('wire:click')?.match(/^([A-Za-z_][A-Za-z0-9_]*)\((\d+)\)$/);const key=index+'-'+n+'-'+i; o.setAttribute('data-nucleas-public-option',key); return {...(call?{transport:{method:call[1],params:[Number(call[2])]}}:{}),value:o.getAttribute('data-value')||clean(o.textContent),label:clean(o.textContent).slice(0,200),selector:'[data-nucleas-public-option="'+key+'"]'}; }) : [];
   const selectedLabels = widget ? [...widget.querySelectorAll('.item[data-value],.react-select__multi-value,.react-select__single-value,[class$="-multiValue"],[class$="-singleValue"]')].map(el=>clean(el.textContent).slice(0,160)).slice(0,20) : [];
   const selected = selectedLabels.length > 0;
   const picker = widget || dropdown ? {open:el.getAttribute('aria-expanded')==='true'||!!(dropdown&&visible(dropdown)),loading:!![...(widget?.parentElement||form).querySelectorAll('[aria-busy="true"],.react-select__loading-indicator,[class*="loadingIndicator"]')].some(visible),searchable:el.tagName==='INPUT'&&!el.readOnly,emptyText:clean(dropdown?.querySelector('[class*="menu-notice"],.no-results,[role="status"]')?.textContent).slice(0,160)} : undefined;
   const constraints=Object.fromEntries(['minlength','maxlength','min','max','step','pattern'].filter(name=>el.hasAttribute(name)).map(name=>[name,el.getAttribute(name).slice(0,512)]));
   return {label:labelFor(el),name:el.name||[...el.attributes].find(a=>/^wire:model(?:\.|$)/.test(a.name))?.value||el.id||'',...(el.type==='file'?{accept:el.accept}:{}),...( ['checkbox','radio'].includes(el.type)?{checked:el.checked}:{}),...(el.type==='radio'?{question:radioQuestion(el)}:{}),...(el.tagName!=='SELECT'&&!['checkbox','radio','file','password'].includes(el.type)&&String(el.isContentEditable?el.textContent:el.value||'').trim()?{filled:true}:{}),type:el.isContentEditable?'richtext':el.tagName==='SELECT'?'select':widget||dropdown?'combobox':el.tagName==='TEXTAREA'?'textarea':el.type||'text',required:el.required||el.getAttribute('aria-required')==='true',selector:root+' [data-nucleas-public-field="'+n+'"]',options,...(Object.keys(constraints).length?{constraints}:{}),...(widget||dropdown?{selected,selectedLabels,picker}:{})};
  });
  const buttonText = el=>clean(el.innerText||el.value||el.getAttribute('aria-label')).slice(0,180);
  const buttonNodes = elements.filter(el=>!el.disabled && visible(el) && ((el.type==='submit' && !/^(?:back|previous|cancel|save draft)$/i.test(buttonText(el))) || el.tagName==='BUTTON' && (forward.test(buttonText(el)) || componentId && /^(?:submit|register|sign in|create account|publish)(?:\s|$)/i.test(buttonText(el)))));
  const buttons = buttonNodes.slice(0,10).map((el,i)=>{el.setAttribute('data-nucleas-public-submit',String(i));return {label:buttonText(el),selector:root+' [data-nucleas-public-submit="'+i+'"]',action:el.hasAttribute('formaction')?el.formAction:action,method:el.hasAttribute('formmethod')?el.formMethod:method,...(componentId?{transportMethod:el.getAttribute('wire:click')}:{} ),step:forward.test(buttonText(el))?'continue':'submit'};});
  const button = buttons.length===1 ? buttons[0] : null;
  const blocked = [];
  if(controls.length>40) blocked.push('This form has too many controls for one supported submission.');
  if(elements.some(el=>el.type==='hidden' && /price|amount|payment|plan/i.test(el.name) && el.value && !/^(?:0(?:\.0+)?|free|basic)$/i.test(el.value))) blocked.push('The form contains a paid or unidentified plan selection.');
  if(captcha) blocked.push('This page has a CAPTCHA or bot challenge.');
  if(controls.some(el=>el.type==='password')) blocked.push('This page requires a login or account creation.');
  return [{selector:root,action,method:method.toLowerCase(),...(componentId?{transport:{kind:'livewire',componentId,method:button?.transportMethod||''}}:{}),freePlanSelected:[...form.querySelectorAll('[role="radio"][aria-checked="true"],input[type="radio"]:checked')].some(el=>/^free\b/i.test(clean(el.innerText||el.closest('label')?.innerText))),step:button?.step||'submit',button:button?.selector||'',buttons,text,instructionText:heading+' '+instructions(form),fields,blocked}];
 }).slice(0,6);
})()`;
