import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import http from 'node:http';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import { submitPublicListing } from './publicSubmission';
import { startFormSession, advanceFormSession, observeFormSession, inspectOperatorSession } from './formSessions';
import type { FormDecision, FormObservation } from '../../src/lib/submissions/formAgent';

const chrome = process.env.TEST_CHROME_PATH;
let available = Boolean(chrome && fs.existsSync(chrome));
try { await import(/* @vite-ignore */ 'playwright' as string); } catch { available = false; }

describe.skipIf(!available)('public listing form in a real browser', () => {
    let server: http.Server;
    let base: string;
    const posts: { path: string; body: string }[] = [];
    const gatewayRequests = new Map<string, string[]>();
    const heading = '<h1>Submit your website</h1>';
    const stepOne = (action: string) => `${heading}<form method="get" action="${action}"><label>Website URL<input name="website" type="url" required></label><button>Continue</button></form>`;
    beforeAll(async () => {
        server = http.createServer((req, res) => {
            res.setHeader('Content-Type', 'text/html');
            const path = new URL(req.url!, 'http://fixture').pathname;
            if (path === '/exact-fill' || path === '/conditional-fill') {
                res.end(`${heading}<form method="post" action="/submit">Free listing.
                  <label>Website<input name="website" type="url" required></label>
                  <label>Company name<input name="companyname" required></label>
                  <label>Description<textarea name="description" required></textarea></label>
                  <button>Submit listing</button></form>${path === '/conditional-fill' ? `<script>
                     document.querySelector('input').oninput=()=>document.querySelector('form').action='/different';
                   </script>` : ''}`);
                return;
            }
            if (path === '/long-menu') {
                const options = Array.from({length:440},(_,i)=>`<option value="v${i}">${i===39?'Business &amp; Economy':i===264?'Recreation » Gambling':'Topic '+i}</option>`).join('');
                res.end(`<meta charset="UTF-8">${heading}<form method="post" action="/submit"><p>Free listing.</p><label>Website<input type="url" name="website" required></label><label>Category<select name="vcat" required>${options}</select></label><button>Submit listing</button></form>`);
                return;
            }
            if (path === '/' && req.method === 'GET') {
                res.end('<h1>Public company homepage</h1><p>' + 'Business products and services for our customers. '.repeat(8) + '</p>');
                return;
            }
            if (path === '/shot-start') { res.end(stepOne('/shot-story')); return; }
            if (path === '/shot-story' || path === '/shot-rejected') {
                res.end(`<title>Submit your startup for free</title><form action="/submit" method="post">
                  <label>Website<input type="url" name="website" required></label>
                  <label>Description<textarea name="description" required></textarea></label>
                  <div class="dropzone">Screenshot * Drag and drop</div><input name="screenshot" type="hidden">
                  <button disabled>Submit listing</button></form><input type="file" hidden accept="image/*">
                  <script>
                  const file=document.querySelector('[type=file]');
                  const dz=document.querySelector('.dropzone').dropzone={options:{url:location.pathname==='/shot-rejected'?'/uploadRejected':'/uploadImage'},files:[],hiddenFileInput:file};
                  file.onchange=async()=>{
                    const data=new FormData(); data.append('userfile',file.files[0]);
                    const response=await fetch(dz.options.url,{method:'POST',body:data});
                    if(response.ok){
                      dz.files=[{status:'success'}];
                      document.querySelector('[name=screenshot]').value='approved.jpg';
                      document.querySelector('button').disabled=false;
                    }
                  };
                  </script>`);
                return;
            }
            if (path === '/editor') {
                res.end(heading + `<form method="post" action="/submit" onsubmit="document.getElementById('job_description').value=document.getElementById('job_description_ifr').contentDocument.body.innerText">
                    Free listing <label>Name<input name="job_title" required></label><label>Website<input name="website" type="url"></label>
                    <label for="job_description">Description</label><textarea hidden name="description" id="job_description"></textarea>
                    <iframe id="job_description_ifr" srcdoc='<body contenteditable="true"><p><br></p></body>'></iframe>
                    <button>&#xE100; Submit listing</button><button>&#xE101; Save as draft</button></form>`);
                return;
            }
            if (path === '/resume-listing') {
                res.end(req.headers.cookie?.includes('fixtureLogin=yes')
                    ? heading + '<form action="/submit" method="post"><p>Free listing.</p><label>Website<input name="website" type="url" required></label><button>Submit listing</button></form>'
                    : '<h1>Create account</h1><form method="post" action="/account-form"><label>Email<input name="email" type="email"></label><label>Password<input name="password" type="password"></label><button>Create account</button></form>');
                return;
            }
            if (path === '/session-api') { res.setHeader('Set-Cookie','fixtureLogin=yes; Path=/'); res.end('OK'); return; }
            if (path === '/empty-dashboard') { res.end('<h1>My account</h1><p>Zero published or pending listings</p><button>&#xE7FD; Log out</button><form><input name="search"><button>Search account</button></form>'); return; }
            if(path==='/human-register'&&req.method==='GET'){
                res.end('<h1>Create account</h1><form method="post" action="/human-account"><label>Email<input name="email" type="email"></label><label>Password<input name="password" type="password"></label><button>Create account</button></form>');return;
            }
            if(path==='/human-account'){
                res.end('<h1>Account dashboard</h1><button>Log out</button><form method="get" action="/new-listing"><button>Create listing</button></form>');return;
            }
            if (req.method === 'GET' && path.startsWith('/ambiguous/')) {
                const mode = path.split('/').at(-1)!;
                res.end(`${heading}<form method="post" action="/ambiguous-create/${mode}"><p>Free listing.</p><label>Website<input name="website" type="url" required></label><button>Free</button></form>`); return;
            }
            if (req.method === 'GET' && path === '/bootstrap-fields') {
                res.end(`${heading}<form method="post" action="/submit"><p><label for="startupname">Startup Name</label><input type="text" class="form-control" name="startupname"></p><p><label for="fulldescription">Description</label><textarea class="form-control" id="fulldescription" name="fulldescription"></textarea></p><div class="custom-control custom-checkbox"><input type="checkbox" class="custom-control-input" id="news" name="news"><label class="custom-control-label" for="news">Newsletter</label></div><div class="form-group"><label>Category</label><div class="css-13cymwt-control"><input role="combobox" aria-label="Category" class="form-control"></div></div><button>Submit Startup</button></form>`); return;
            }
            if (req.method === 'GET' && path.startsWith('/announcements/')) {
                const mode=path.split('/').at(-1)!;
                res.end(`${heading}<style>.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(1px,1px,1px,1px)}</style>
                  <form method="post" action="/submit" aria-live="polite"><p id="terms" ${mode==='terms'?'style="display:contents"':''}>Free listing.</p>
                  <label>Company name<input name="company" required onfocus="update()"></label><label>Website<input name="website" type="url" required></label><label>Description<textarea name="description" required></textarea></label>
                  <div class="react-select"><span id="speech" class="sr" role="log" aria-live="polite">option Business tools, selected.</span><div class="react-select__control"><span class="react-select__multi-value">Business tools</span><input role="combobox" aria-label="Category" aria-required="true"></div></div>
                  <p id="general" role="status" aria-live="polite">All details ready.</p><button>Submit listing</button></form><script>
                  const mode=${JSON.stringify(mode)};
                  function update(){
                    const speech=document.getElementById('speech');speech.textContent='';
                    if(mode==='warning')speech.textContent='Payment required. Fee $29.';
                    if(mode==='alert'){speech.setAttribute('role','alert');speech.textContent='You must accept the new license.';}
                    if(mode==='assertive'){speech.setAttribute('aria-live','assertive');speech.textContent='You must accept the new license.';}
                    if(mode==='terms')document.getElementById('terms').textContent='Free listing. All content is licensed for resale.';
                    if(mode==='general')document.getElementById('general').textContent='You must accept the new license.';
                    if(mode==='lost')document.querySelector('.react-select__multi-value').remove();
                  }
                  if(mode==='thinking'){const observer=new MutationObserver(()=>{if(document.forms[0].hasAttribute('data-nucleas-public-form')){observer.disconnect();setTimeout(update,100);}});observer.observe(document.forms[0],{attributes:true});}
                  </script>`);return;
            }
            if(req.method==='GET' && path==='/sparse-listing'){
                res.end('<form method="post" action="/submit"><p>Free listing.</p><label>Website<input type="url" name="website" required></label><label>Description<textarea name="description" required></textarea></label><button>Submit listing</button></form>');
                return;
            }
            if (req.method === 'GET' && path.startsWith('/fill-change/')) {
                const mode = path.split('/').at(-1)!;
                res.end(`${heading}<form method="post" action="/submit"><p id="terms">Free listing.</p><label>Company name<input name="company" required></label><label>Website<input name="website" type="url" required></label><label>Description<textarea name="description" maxlength="250" required oninput="refresh(this)"></textarea></label><p id="usage">${mode === 'remaining' ? '250 characters remaining' : 'Characters: 0 / 250'}</p><button id="send">Submit listing</button></form><script>
                function refresh(input){
                  const mode=${JSON.stringify(mode)},form=input.form;
                  document.getElementById('usage').textContent=mode==='remaining'?(250-input.value.length)+' characters remaining':'Characters: '+input.value.length+' / 250';
                  if(mode==='limit')input.maxLength=100;
                  if(mode==='price')document.getElementById('terms').textContent='Payment required. Listing fee $29.';
                  if(mode==='terms')document.getElementById('terms').textContent='Free listing. You agree to license this content for resale.';
                  if(mode==='button')document.getElementById('send').textContent='Pay $29';
                  if(mode==='destination')form.action='/billing';
                  if(mode==='required'){const label=document.createElement('label');label.textContent='Agree to license';const checkbox=document.createElement('input');checkbox.type='checkbox';checkbox.required=true;label.append(checkbox);form.append(label);}
                }
                </script>`); return;
            }
            if(req.method==='GET'&&path==='/rich'){res.end(stepOne('/rich/details'));return;}
            if(req.method==='GET'&&path==='/rich/details'){
                const picker=(id:string,label:string)=>`<div class="react-select"><span id="${id}-speech" role="log" aria-live="polite" style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(1px,1px,1px,1px)"></span><div class="react-select__control" id="${id}-control"><input id="${id}-input" role="combobox" aria-required="true" aria-controls="${id}-list" aria-expanded="false" placeholder="${label}" onclick="openPicker('${id}')" oninput="searchPicker('${id}')"><input type="hidden" name="${id}"></div></div><div role="listbox" id="${id}-list" hidden></div>`;
                res.end(`${heading}<form method="post" action="/rich/save"><label>Product name<input name="name" required></label><label>Description<textarea name="description" maxlength="250" required oninput="document.getElementById('counter').textContent='Characters: '+this.value.length+' / 250'"></textarea></label><p id="counter">Characters: 0 / 250</p>${picker('category','Category names...')}${picker('competitor','Product names...')}<label>Contact email<input type="email" name="email" required></label><input type="hidden" name="csrf" value="rich-token"><p>Promotion $75 or free listing.</p><button name="plan" value="paid">$75</button><button name="plan" value="free">Free</button></form><script>
                function openPicker(id){document.getElementById(id+'-list').hidden=false;document.getElementById(id+'-input').setAttribute('aria-expanded','true');}
                function searchPicker(id){const input=document.getElementById(id+'-input'),list=document.getElementById(id+'-list');input.removeAttribute('placeholder');list.innerHTML='';input.setAttribute('aria-busy','true');setTimeout(()=>{const choices=id==='category'?['Productivity','Business tools']:['Example Product'];for(const label of choices){const option=document.createElement('div');option.setAttribute('role','option');option.dataset.value=label;option.textContent=label;option.onclick=()=>choose(option,id);list.append(option);}input.setAttribute('aria-busy','false');if(id==='category')setTimeout(()=>list.prepend(list.lastElementChild),900);},1200);}
                function choose(option,id){const root=document.getElementById(id+'-control');root.querySelector('[type=hidden]').value=option.dataset.value;const chip=document.createElement('span');chip.className='react-select__multi-value';chip.textContent=option.textContent;root.append(chip);document.getElementById(id+'-input').value='';document.getElementById(id+'-speech').textContent='option '+option.textContent+', selected.';}
                for(const field of document.querySelectorAll('[name=name],[name=email],textarea'))field.addEventListener('focus',()=>{for(const speech of document.querySelectorAll('[role=log]'))speech.textContent='';});
                document.addEventListener('keydown',event=>{if(event.key==='Escape')for(const id of ['category','competitor']){document.getElementById(id+'-list').hidden=true;document.getElementById(id+'-input').setAttribute('aria-expanded','false');}});
                </script>`);return;
            }
            if (req.method === 'GET' && path.startsWith('/gateway-start/')) {
                const mode = path.split('/').at(-1)!;
                const action = `/gateway/${mode}`;
                const form = stepOne(action);
                if (mode.startsWith('turbo')) {
                    res.end(form.replace('<form ', `<form onsubmit="event.preventDefault();fetch('${action}?'+new URLSearchParams(new FormData(this))).then(async r=>{const html=await r.text();${mode === 'turbo' ? "history.pushState({},'',r.url);" : ''}document.body.innerHTML=html;document.title='Gateway error HTTP '+r.status;})" `));
                } else if (mode === 'post' || mode === 'post-redirect') {
                    res.end(form.replace('method="get"', 'method="post"').replace('<button>', '<p>Free listing.</p><button>'));
                } else res.end(form);
                return;
            }
            if (req.method === 'GET' && path.startsWith('/gateway/')) {
                const requests = gatewayRequests.get(path) ?? [];
                requests.push(req.url!); gatewayRequests.set(path, requests);
                const mode = path.split('/').at(-1)!;
                if (['recover', 'turbo', 'turbo-same-url', 'initial'].includes(mode) && requests.length >= (mode === 'initial' ? 2 : 3)) {
                    res.end(mode === 'initial' ? stepOne('/wizard/details') : `${heading}<form method="post" action="/submit"><p>Free listing.</p><label>Description<textarea name="description" required></textarea></label><button>Submit listing</button></form>`);
                    return;
                }
                res.statusCode = mode.endsWith('persistent') || mode === 'challenge' ? 503 : 502;
                res.end(`<title>Gateway unavailable</title><h1>Temporarily unavailable</h1>${mode === 'challenge' ? '<div class="g-recaptcha">Verify you are human</div>' : ''}<script>for(let i=0;i<4;i++)fetch('/g/collect',{method:'POST',body:'analytics'}).catch(()=>{});</script>`);
                return;
            }
            if (req.method === 'GET' && path === '/wizard/iframe') {
                res.end(stepOne('/wizard/iframe-details')); return;
            }
            if (req.method === 'GET' && path === '/wizard/iframe-details') {
                res.end(stepOne('/wizard/details') + '<iframe src="/gateway/iframe"></iframe>'); return;
            }
            if (req.method === 'GET' && path === '/wizard/analytics-only') {
                res.end(stepOne('/wizard/analytics-only').replace('<form ', `<form onsubmit="event.preventDefault();Promise.allSettled(Array.from({length:4},()=>fetch('/g/collect',{method:'POST'}))).then(()=>document.getElementById('feedback').innerHTML='<div class=error-message>Website lookup unavailable.</div>')" `) + '<div id="feedback"></div>'); return;
            }
            if (req.method === 'GET' && path === '/wizard/inline-gateway') {
                res.end(stepOne('/gateway/inline').replace('<form ', `<form onsubmit="event.preventDefault();fetch('/gateway/inline').then(()=>document.getElementById('feedback').innerHTML='<div class=error-message>Temporary lookup failure, please try later.</div>')" `) + '<div id="feedback"></div>'); return;
            }
            if (req.method === 'GET' && path === '/wizard/delayed') {
                res.end(stepOne('/wizard/details').replace('<form ', `<form onsubmit="event.preventDefault();this.querySelector('button').disabled=true;setTimeout(()=>location.href='/wizard/details',2800)" `)); return;
            }
            if (req.method === 'GET' && path === '/wizard/lookup-failed') {
                res.end(stepOne('/lookup-error').replace('<form ', `<form onsubmit="event.preventDefault();fetch('/lookup-error').then(r=>r.text()).then(t=>{document.title='Website lookup failed';document.querySelector('h1').textContent='Website lookup failed';document.querySelector('#feedback').innerHTML=t})" `) + '<div id="feedback"></div>'); return;
            }
            if (req.method === 'GET' && path === '/lookup-error') { res.statusCode = 422; res.end('<div class="alert-warning">We could not retrieve the website. Check its URL.</div>'); return; }
            if (req.method === 'GET' && path === '/wizard/blocked-lookup') {
                res.end(stepOne('/blocked-lookup').replace('<form ', `<form onsubmit="event.preventDefault();fetch('/blocked-lookup',{method:'POST'}).catch(()=>{document.querySelector('#feedback').innerHTML='<div class=error-message>Lookup failed.</div>'})" `) + '<div id="feedback"></div>'); return;
            }
            if (req.method === 'GET' && path === '/wizard/text-only') {
                res.end(stepOne('/wizard/text-only').replace(heading, '<h1>Directory</h1>').replace('<label>', '<p>Submit your website</p><label>').replace('<form ', `<form onsubmit="event.preventDefault();document.querySelector('#feedback').textContent='Still preparing...'" `) + '<p id="feedback"></p><form><label>Find a member<input name="member"></label><button>Find</button></form>'); return;
            }
            if (req.method === 'GET' && path === '/wizard/query-progress') {
                res.end(stepOne('/wizard/details').replace('<form ', `<form onsubmit="event.preventDefault();history.replaceState({},'',location.pathname+'?loading=1');setTimeout(()=>location.href='/wizard/details',2200)" `)); return;
            }
            if (req.method === 'GET' && path === '/contact-email') {
                res.end(`${heading}<form method="post" action="/submit"><p>Free listing.</p><label>Website<input type="url" name="website" required></label><label>Reply address<input type="email" name="email" required></label><button>Submit listing</button></form>`); return;
            }
            if (req.method === 'GET' && path === '/guided/quick-check') {
                res.end(`${heading}<form method="post" action="/submit"><p>Free listing.</p><div class="form-group"><label for="sn">Startup Name</label><input id="sn" class="form-control" name="startup_name" required></div><label>Website<input type="url" class="form-control" name="website" required></label><label>Quick Check: What is 2+3?<input class="form-control" name="check" required></label><fieldset><legend>Which of these would best describe your submission?</legend><label><input type="radio" name="stage" value="idea" required>Idea</label><label><input type="radio" name="stage" value="business">Existing business</label></fieldset><button>Submit Startup</button></form>`); return;
            }
            if (req.method === 'GET' && path === '/guided/radios') {
                res.end(`${heading}<form method="post" action="/submit"><p>Free listing.</p><label>Website<input type="url" name="website" required></label><fieldset><legend>How much are you planning to spend on marketing over the next 90 days?</legend><label><input type="radio" name="budget" value="0" required>Nothing</label><label><input type="radio" name="budget" value="5k">$5,000+</label></fieldset><div><p>Which of these would best describe your submission?</p><label><input type="radio" name="stage" value="idea">Idea</label><label><input type="radio" name="stage" value="business">Existing business</label></div><label><input type="checkbox" name="news">Subscribe to our newsletter</label><button>Submit Startup</button></form>`); return;
            }
            if (req.method === 'GET' && path === '/guided/mixed') {
                res.end(`${heading}<form method="post" action="/submit"><label>What should visitors call you?<input name="brand" required></label><label>Your home on the web<input type="url" name="homepage" required></label><label>Introduce yourself<textarea name="intro" required></textarea></label><p>Priority listing $75 includes newsletter promotion.</p><button name="plan" value="paid">$75</button><button name="plan" value="free">Free</button></form>`); return;
            }
            if (req.method === 'GET' && path === '/guided/picker') {
                res.end(`${heading}<form method="post" action="/submit"><p>Free listing.</p><label>Website<input name="website" type="url" required></label><div class="selectize-control"><input aria-label="Category" placeholder="Search categories" onclick="this.parentElement.querySelector('.selectize-dropdown').style.display='block'"><input type="hidden" name="category"><div class="selectize-dropdown" style="display:none"><div data-selectable data-value="tools" onclick="this.closest('.selectize-control').querySelector('[name=category]').value='tools';this.closest('.selectize-control').insertAdjacentHTML('beforeend','<span class=item data-value=tools>Business tools</span>');this.parentElement.style.display='none'">Business tools</div></div></div><button>Submit listing</button></form>`); return;
            }
            if (req.method === 'GET' && path === '/guided/aria-picker') {
                res.end(`${heading}<form method="post" action="/submit"><p>Free listing. Choose two categories.</p><label>Website<input name="website" type="url" required></label><div><label>Categories</label><div class="react-select__control"><input role="combobox" aria-required="true" aria-controls="category-options" onclick="document.getElementById('category-options').hidden=false"></div></div><label><input type="checkbox" name="subscribe">Send marketing emails</label><button>Submit listing</button></form><div role="listbox" id="category-options" hidden><div role="option" onclick="pick(this,'Business tools')">Business tools</div><div role="option" onclick="pick(this,'Productivity')">Productivity</div></div><script>function pick(el,label){const token=document.createElement('span');token.className='react-select__multi-value';token.textContent=label;document.querySelector('.react-select__control').append(token);el.remove();document.getElementById('category-options').hidden=true;}</script>`); return;
            }
            if (req.method === 'GET' && path === '/wizard/login-start') { res.end(stepOne('/login')); return; }
            if (req.method === 'GET' && path === '/wizard/terms-notice') { res.end(stepOne('/wizard/details').replace('<button>', '<p>By continuing you agree to our terms of service and privacy policy.</p><button>')); return; }
            if (req.method === 'GET' && path === '/login') { res.end('<h1>Sign in to continue</h1><form><label>Password<input type="password" value="do-not-record"></label><button>Sign in</button></form>'); return; }
            if (req.method === 'GET' && path === '/wizard') { res.end(stepOne('/wizard/details')); return; }
            if (req.method === 'GET' && path === '/wizard/details') { res.end(`${heading}<form method="post" action="/wizard/review"><p>Free listing.</p><label>Description<textarea name="description" required></textarea></label><button>Continue</button></form>`); return; }
            if (req.method === 'GET' && path === '/wizard/captcha-start') { res.end(stepOne('/captcha')); return; }
            if (req.method === 'GET' && path === '/wizard/paid-start') { res.end(stepOne('/paid')); return; }
            if (req.method === 'GET' && path === '/wizard/loop') { res.end(stepOne('/wizard/loop')); return; }
            if (req.method === 'GET' && path === '/wizard/partial') { res.end(stepOne('/wizard/partial').replace('method="get"', 'method="post"')); return; }
            if (req.method === 'GET' && path.startsWith('/wizard/long/')) { res.end(stepOne('/wizard/long/' + (Number(path.split('/').at(-1)) + 1))); return; }
            if (req.method === 'GET' && path === '/wizard/no-free') { res.end(stepOne('/wizard/unpriced')); return; }
            if (req.method === 'GET' && path === '/wizard/unpriced') { res.end(`${heading}<form method="post" action="/submit"><p>Review your listing.</p><button>Submit listing</button></form>`); return; }
            if (req.method === 'GET' && path === '/wizard/unrelated') { res.end(stepOne('/wizard/newsletter').replace('<button>', '<p>Free listing.</p><button>')); return; }
            if (req.method === 'GET' && path === '/wizard/newsletter') { res.end(`${heading}<p>This step is unavailable.</p><form method="post" action="/newsletter"><p>Join our newsletter.</p><input type="email" name="email"><button>Subscribe</button></form>`); return; }
            if (req.method === 'GET' && path === '/wizard/late') {
                res.end(heading + `<main>Loading…</main>
                  <script>setTimeout(()=>document.querySelector('main').innerHTML='<form method="post" action="/submit"><p>Free listing.</p><label>Website<input name="website" type="url" required></label><label>Description<textarea name="description" required></textarea></label><button>Submit listing</button></form>',1200)</script>`); return;
            }
            if (req.method === 'GET' && path === '/wizard/js') {
                res.end(`${heading}<form method="post" action="/submit"><p>Free listing.</p><section id="one"><label>Website<input name="website" type="url" required></label></section><section id="two" style="display:none"><label>Description<textarea name="description" required></textarea></label></section><button type="button" onclick="document.getElementById('one').style.display='none';document.getElementById('two').style.display='block';this.textContent='Submit listing';this.type='submit';this.onclick=null;event.preventDefault();">Next</button></form>`); return;
            }
            if (req.method === 'POST') {
                let body = ''; req.on('data', chunk => { body += chunk; });
                req.on('end', () => {
                    posts.push({ path: req.url!, body });
                    if(path==='/uploadRejected'){res.writeHead(422);res.end('Image rejected');return;}
                    if (path.startsWith('/ambiguous-create/')) {
                        const mode = path.split('/').at(-1)!;
                        if (mode === 'login') { res.end('<h1>Create an account</h1><form method="post" action="/register"><input type="password" name="password"><button>Create account</button></form>'); return; }
                        if (mode === 'newsletter') { res.end('<h1>More from this site</h1><form method="post" action="/newsletter"><p>Join our newsletter</p><input type="email" name="email"><button>Subscribe</button></form>'); return; }
                        if (mode === 'repeat') { res.end(`${heading}<form method="post" action="${path}"><p>Free listing.</p><label>Website<input name="website" type="url" required></label><button>Free</button></form>`); return; }
                        const notice = mode === 'draft' ? '<p>Your listing was saved as a draft. Finish the remaining steps.</p>' : mode === 'confirmed' ? '<p>Your listing has been submitted for review.</p>' : mode === 'validation' ? '<div role="alert">The listing details could not be saved.</div>' : '';
                        const price = mode === 'paid' ? '<p>Payment required: $99</p>' : '';
                        res.end(`<title>Select Competitors</title><h1>Select Competitors</h1>${notice}<form method="post" action="/ambiguous-finish"><p>Choose a competitor for your listing.</p>${price}<label>Competitor<select name="competitor" required><option value="peer">Approved Peer</option></select></label><button>Complete listing</button></form>`); return;
                    }
                    if (path === '/gateway/post') { res.statusCode = 502; res.end('<h1>Your listing has been submitted for review.</h1>'); return; }
                    if (path === '/gateway/post-redirect') { res.statusCode = 303; res.setHeader('Location', '/gateway/after-post'); res.end(); return; }
                    if (path === '/wizard/partial') { res.end(`${heading}<form method="post" action="/submit"><p>Free listing.</p><div class="g-recaptcha">Verify</div><button>Submit listing</button></form>`); return; }
                    if (path === '/wizard/review') { res.end(`${heading}<form method="post" action="/submit"><p>Free listing. Review the prepared entry.</p><input type="hidden" name="csrf" value="wizard-token"><button>Submit listing</button></form>`); return; }
                    res.end(req.url === '/unconfirmed' ? '<h1>Request processed</h1>' : req.url === '/slow-confirmation' ? '<h1>Processing listing</h1><script>setTimeout(()=>document.querySelector("h1").textContent="Your listing has been submitted for review.",2800)</script>' : '<h1>Your listing has been submitted for review.</h1>');
                });
                return;
            }
            const type = path;
            const extra = type === '/captcha' ? '<div class="g-recaptcha">Please verify</div>'
                : type === '/optional-links' ? '<label>Have an iPhone app? Paste its App Store link to fill this form faster (optional)<input type="url" name="app"></label><label>YouTube Video URL<input type="url" name="youtube"></label><label>City<input name="city"></label>'
                : type === '/optional-resume' ? '<label>Tagline (optional)<input name="tagline" pattern="[A-Z]+"></label>'
                : type === '/consent' ? '<label><input type="checkbox" required>I agree to the terms</label>'
                : type === '/file' ? '<label>Logo<input type="file" required name="logo"></label>'
                : type === '/missing' ? '<label>Work email<input type="email" required name="contact"></label>' : '';
            res.end(`<!doctype html><html><body><h1>Submit your website</h1><form method="post" action="${type === '/uncertain' ? '/unconfirmed' : type === '/delayed-confirmation' ? '/slow-confirmation' : '/submit'}">
                <p>${type === '/paid' ? 'Listing fee: $29. Payment required.' : 'Free listing.'}</p>
                <label>Company name<input name="company" required></label>
                <label>Website<input name="website" type="url" required></label>
                <label>Description<textarea name="description" required></textarea></label>
                <input name="csrf" type="hidden" value="site-token">${extra}<button type="submit">Submit listing</button>
                </form><script>fetch('/background-write', {method:'POST',body:'not allowed'}).catch(()=>{});</script></body></html>`);
        });
        await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
        base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });
    afterAll(async () => { await new Promise<void>(resolve => server.close(() => resolve())); });
    const submit = (path: string) => submitPublicListing({ url: base + path, targetUrl: 'https://business.org/', companyName: 'Business', description: 'A verified company description.', fields: [] }, { allowInsecure: true, executablePath: chrome });
    it.each([false,true])('rechecks a native selection against the current page after a reorder (removed=%s)',async removed=>{
        const start=posts.length;
        let update:()=>Promise<unknown>;
        let changed=false;
        const result=await submitPublicListing({nativeMenu:true,url:base+'/long-menu',targetUrl:'https://business.org/',companyName:'Business',description:'Approved text',fields:[]},{
            allowInsecure:true,executablePath:chrome,
            onPage:page=>{update=()=>page.evaluate(removed?
                'document.querySelector("option[value=v39]").remove()':
                'document.querySelector("select").append(document.querySelector("option[value=v39]"))');},
            decide:async o=>{
                if(o.controlResult?.action==='choose'&&o.controlResult.verified)return {action:'advance',form:0,button:0,mappings:[],reason:'Submit free form.'};
                if(changed)return {action:'handoff',reason:'The choice changed. Check the current options.'};
                const menu=o.forms[0].fields[1];
                if(!menu.menu?.search)return {action:'inspect',form:0,field:1,search:'economy',reason:'Check business categories.'};
                await update();
                changed=true;
                return {action:'choose',form:0,field:1,option:0,reason:'Select observed business category.'};
            }});
        expect(changed).toBe(true);
        expect(result.status,result.message).toBe(removed?'manual':'submitted');
        expect(posts.slice(start).filter(p=>p.path==='/submit').map(p=>new URLSearchParams(p.body).get('vcat'))).toEqual(removed?[]:['v39']);
    },30000);

    it.each([false,true])('verifies an approved public field batch and stops on destination drift (changed=%s)',async changed=>{
        const start=posts.length;
        const snapshots:boolean[][]=[];
        const result=await submitPublicListing({url:base+(changed?'/conditional-fill':'/exact-fill'),targetUrl:'https://business.org/',companyName:'Business',description:'Approved copy',fields:[]},{
            allowInsecure:true, executablePath:chrome, decide:async o=>{
                snapshots.push(o.forms[0].fields.map(f=>!!f.filled));
                if(snapshots.length===1)return {action:'fill_known',form:0,fields:[0,1,2],reason:'Fill public fields.'};
                if(changed || snapshots.length>2)return {action:'handoff',reason:'Automation paused. Check the site.'};
                return {action:'advance',form:0,button:0,mappings:[],reason:'Send approved listing.'};
            }});
        expect(snapshots[1],result.message).toEqual(changed?[true,false,false]:[true,true,true]);
        expect(posts.slice(start)).toHaveLength(changed?0:1);
        if(!changed)expect(result.status,result.message).toBe('submitted');
    },30000);
    it('can inspect a late native category, choose it, and send once after fresh validation',async()=>{
        const start=posts.length;
        const result=await submitPublicListing({nativeMenu:true,url:base+'/long-menu',targetUrl:'https://business.org/',companyName:'Business',description:'Approved text',fields:[]},{
            allowInsecure:true,executablePath:chrome,decide:async o=>{
                const menu=o.forms[0].fields[1];
                if(o.controlResult?.action==='choose'&&o.controlResult.verified)return {action:'advance',form:0,button:0,mappings:[],reason:'Send the prepared listing.'};
                if(menu.menu?.total!==440)throw Error('Missing complete options');
                if(!menu.menu.search)return {action:'inspect',form:0,field:1,search:'gambling',reason:'Find the matching category.'};
                return {action:'choose',form:0,field:1,option:menu.options.findIndex(x=>x.label.includes('Gambling')),reason:'Use the observed option.'};
            }});
        expect(result.status,result.message).toBe('submitted');
        expect(posts.slice(start).filter(p=>p.path==='/submit').map(p=>new URLSearchParams(p.body).get('vcat'))).toEqual(['v264']);
    },30000);
    it.each(['/sparse-listing','/fill-change/remaining'])('recovers exactly one approved field without clicking a submit button on %s',async path=>{
        const start=posts.length;
        const reply=await startFormSession({url:base+path,targetUrl:'https://business.org/',companyName:'Business',description:'Approved copy',fields:[]},{allowInsecure:true,executablePath:chrome});
        if(reply.state!=='waiting')throw Error('Expected waiting browser');
        try{
            const frame=await inspectOperatorSession(reply.sessionId,reply.revision);
            const index=path==='/sparse-listing'?0:1;
            expect(frame?.targets).toContain('0-'+index);
            let next=await advanceFormSession({sessionId:reply.sessionId,revision:reply.revision,frameKey:frame!.fingerprint,
                decision:{action:'prefill',form:0,field:index,reason:'Recover approved website'}});
            for(let retries=0;next.state==='running'&&retries<4;retries++)next=await advanceFormSession({sessionId:reply.sessionId});
            if(next.state!=='waiting')throw Error('Expected another observation, got '+next.state);
            expect(next.observation.forms[0].fields.map(f=>!!f.filled)).toEqual(index?[false,true,false]:[true,false]);
            expect(posts).toHaveLength(start);
        }finally{await advanceFormSession({sessionId:reply.sessionId,cancel:true});}
    });
    it('renders a value-free layout only for the waiting revision and refuses vision during takeover',async()=>{
        const start=posts.length;
        const reply=await startFormSession({url:base+'/free',targetUrl:'https://business.org/',companyName:'Secret Company',description:'Verified description',fields:[]},{allowInsecure:true,executablePath:chrome});
        if(reply.state!=='waiting')throw Error('Expected waiting browser');
        try{
            expect(await inspectOperatorSession(reply.sessionId,reply.revision+1)).toBeNull();
            const frame=await inspectOperatorSession(reply.sessionId,reply.revision);
            expect(frame?.image).toMatch(/^data:image\/png;base64,/);
            expect(JSON.stringify(frame)).not.toContain('Secret Company');
            await observeFormSession(reply.sessionId,true);
            expect(await inspectOperatorSession(reply.sessionId,reply.revision)).toBeNull();
            expect(posts).toHaveLength(start);
        }finally{await advanceFormSession({sessionId:reply.sessionId,cancel:true});}
    });
    it('uploads a public screenshot on step two and rechecks the enabled button before submitting once', async () => {
        const start = posts.length;
        const result = await submitPublicListing({
            url: base + '/shot-start', targetUrl: base + '/', companyName:'Business', description:'Business services', fields:[],
        }, {allowInsecure:true,executablePath:chrome});
        expect(result.status, result.message + JSON.stringify(posts.slice(start).map(p=>p.path))).toBe('submitted');
        expect(posts.slice(start).map(p=>p.path)).toEqual(['/uploadImage','/submit']);
        expect(posts[start].body).toContain('filename="platform-screenshot.jpg"');
        expect(posts[start+1].body).toContain('screenshot=approved.jpg');
    });
    it('never submits or repeats a rejected screenshot upload after handback', async () => {
        const start = posts.length;
        let handoffs = 0;
        const result = await submitPublicListing({
            url: base + '/shot-rejected', targetUrl: base + '/', companyName:'Business', description:'Business services', fields:[],
        }, {allowInsecure:true,executablePath:chrome,humanHandoff:async()=>++handoffs===1});
        expect(result.status).not.toBe('submitted');
        expect(result.message).toMatch(/screenshot/i);
        expect(posts.slice(start).map(p=>p.path)).toEqual(['/uploadRejected']);
    });
    it('submits once without a handoff when optional links and location contain research instructions', async () => {
        const start = posts.length;
        let handoffs = 0;
        const result = await submitPublicListing({
            url: base + '/optional-links', targetUrl: 'https://business.org/', companyName: 'Business',
            description: 'A verified company description.', fields: [
                { label: 'Have an iPhone app? Paste its App Store link to fill this form faster (optional)', value: 'Leave blank.' },
                { label: 'YouTube Video URL', value: 'No video found' },
                { label: 'City', value: 'Leave blank; the form asks for a country first.' },
            ],
        }, {
            allowInsecure: true, executablePath: chrome,
            decide: async () => ({ action: 'advance', form: 0, button: 0, mappings: [{field:3,source:3}], reason: 'Send listing' }),
            humanHandoff: async () => { handoffs++; return false; },
        });
        expect(result.status, result.message).toBe('submitted');
        expect(handoffs).toBe(0);
        expect(posts.slice(start)).toHaveLength(1);
        const body = new URLSearchParams(posts[start].body);
        for (const key of ['app','youtube','city']) expect(body.get(key)).toBe('');
        expect(body.get('website')).toBe('https://business.org/');
    });
    it('resumes after clearing an invalid optional suggestion without replaying the handoff', async () => {
        const start = posts.length;
        let handoffs = 0;
        const result = await submitPublicListing({
            url: base + '/optional-resume', targetUrl: 'https://business.org/', companyName: 'Business',
            description: 'A verified company description.', fields: [{ label: 'Tagline', value: 'lowercase' }],
        }, {
            allowInsecure: true, executablePath: chrome,
            humanHandoff: async page => {
                if (++handoffs > 1) return false;
                const tagline = page.locator('input[name="tagline"]');
                expect(await tagline.inputValue()).toBe('lowercase');
                expect(posts.length).toBe(start);
                await tagline.fill('');
                return true;
            },
        });
        expect(result.status, result.message).toBe('submitted');
        expect(handoffs).toBe(1);
        expect(posts.slice(start)).toHaveLength(1);
        const body = new URLSearchParams(posts[start].body);
        expect(body.get('tagline')).toBe('');
        expect(body.get('website')).toBe('https://business.org/');
    });
    it('fills a framed listing editor and sends the listing once with a separate draft button', async () => {
        const start = posts.length;
        const result = await submit('/editor');
        expect(result.status, result.message).toBe('submitted');
        expect(posts.slice(start)).toHaveLength(1);
        const body = new URLSearchParams(posts[start].body);
        expect(body.get('description')).toBe('A verified company description.');
        expect(body.get('job_title')).toBe('Business');
    });
    it('resumes a human API login from an empty dashboard and submits the authorized listing exactly once', async () => {
        const start = posts.length;
        let handoffs = 0;
        const result = await submitPublicListing({ url: base + '/resume-listing', targetUrl: 'https://business.org/', companyName: 'Business', description: 'Useful tools.', fields: [], contactEmail: 'listing@business.org', accountAccess: true }, {
            allowInsecure: true, executablePath: chrome,
            decide: async observation => observation.forms.some(form => form.fields.some(field => field.type === 'url'))
                ? { action: 'advance', form: 0, button: 0, mappings: [], reason: 'Submit the approved free listing.' }
                : { action: 'handoff', reason: 'Complete account access.' },
            humanHandoff: async page => {
                if (++handoffs > 1) return false;
                await page.evaluate(`fetch('/session-api',{method:'POST',body:JSON.stringify({email:'listing@business.org',password:'fixture'})}).then(r=>r.text())`);
                await page.goto(base + '/empty-dashboard', {waitUntil:'domcontentloaded', timeout:5000});
                return true;
            },
        });
        expect(result.status, result.message).toBe('submitted');
        expect(posts.slice(start).map(post => post.path)).toEqual(['/submit']);
        expect(handoffs).toBe(1);
        expect(result.actions?.map(action => action.kind)).toEqual(['account','submit']);
    });
    it('preserves one final POST across repeated handbacks when the site has no receipt', async () => {
        const start = posts.length;
        let handoffs = 0;
        const result = await submitPublicListing({ url: base + '/uncertain', targetUrl: 'https://business.org/', companyName: 'Business', description: 'Useful tools.', fields: [] }, {
            allowInsecure: true, executablePath: chrome,
            decide: async observation => observation.receiptCheck
                ? { action: 'handoff', reason: 'No listing receipt found.' }
                : { action: 'advance', form: 0, button: 0, mappings: [], reason: 'Submit approved free listing.' },
            humanHandoff: async () => ++handoffs <= 2,
        });
        expect(result.status).toBe('uncertain');
        expect(handoffs).toBe(2);
        expect(result.confirmation).toBeFalsy();
        expect(posts.slice(start).map(post => post.path)).toEqual(['/unconfirmed']);
    }, 30_000); // Includes the worker's 12s receipt wait, two handbacks and Chrome startup.
    it('resumes inspection after human registration without treating the account as a listing',async()=>{
        let handoffs=0;const observations:FormObservation[]=[];
        const result=await submitPublicListing({url:base+'/human-register',targetUrl:'https://business.org/',companyName:'Business',description:'Useful tools.',fields:[],contactEmail:'listing@business.org',accountAccess:true},{
            allowInsecure:true,executablePath:chrome,
            decide:async observation=>{observations.push(observation);return {action:'handoff',reason:'Fixture human step'};},
            humanHandoff:async page=>{
                if(++handoffs>1)return false;
                await page.evaluate('document.querySelector("form").requestSubmit()');
                await page.waitForTimeout(800);
                return true;
            },
        });
        expect(handoffs).toBe(2);
        expect(result.status).toBe('manual');
        expect(result.account).toMatchObject({status:'signed_in',passwordManaged:false});
        expect(observations.some(o => o.feedback?.includes('Account access is separate'))).toBe(true);
    });
    it('plans from the listing form selected by the person during handoff', async () => {
        let moved = false;
        const observations: FormObservation[] = [];
        await submitPublicListing({ url: base + '/human-register', targetUrl: 'https://business.org/', companyName: 'Business', description: 'Useful tools.', fields: [], accountAccess: true, contactEmail: 'listing@business.org' }, {
            allowInsecure: true, executablePath: chrome,
            decide: async observation => { observations.push(observation); return { action: 'handoff', reason: 'Fixture inspection only.' }; },
            humanHandoff: async page => {
                if (moved) return false;
                moved = true;
                await page.evaluate("setTimeout(() => location.assign('/contact-email'), 50)");
                return true;
            },
        });
        const resumed = observations.find(observation => observation.feedback?.includes('handed back'));
        expect(resumed?.url).toBe(base + '/contact-email');
        expect(resumed?.forms.length).toBeGreaterThan(0);
        expect(resumed?.receiptCheck).toBeUndefined();
    });
    it('retains the selected page through an unreadable handback and reads forms with shadowed properties', async () => {
        let visits = 0;
        const observations: FormObservation[] = [];
        const count = posts.length;
        await submitPublicListing({ url: base + '/human-register', targetUrl: 'https://business.org/', companyName: 'Business', description: 'Useful tools.', fields: [], accountAccess: true, contactEmail: 'listing@business.org' }, {
            allowInsecure: true, executablePath: chrome,
            decide: async observation => { observations.push(observation); return { action: 'handoff', reason: 'Fixture inspection only.' }; },
            humanHandoff: async (page, receipt) => {
                visits++;
                if (visits === 1) {
                    await page.goto(base + '/contact-email', { waitUntil: 'domcontentloaded', timeout: 5000 });
                    await page.evaluate(`document.querySelector('form').insertAdjacentHTML('beforeend','<input name="action"><input name="method"><input name="elements">');window.originalWalker=document.createTreeWalker;document.createTreeWalker=()=>{throw Error('Fixture read interruption')}`);
                    return true;
                }
                if (visits === 2) {
                    expect(receipt.message).toContain('read did not send any data');
                    expect(page.url()).toBe(base + '/contact-email');
                    await page.evaluate('document.createTreeWalker=window.originalWalker');
                    return true;
                }
                return false;
            },
        });
        const form = observations.find(o => o.url === base + '/contact-email')?.forms[0];
        expect(form?.method).toBe('post');
        expect(form?.fields.map(field => field.name)).toEqual(expect.arrayContaining(['action','method','elements']));
        expect(posts).toHaveLength(count);
    });
    it('fills the job email in the live form even if the model maps an older research value', async () => {
        const count = posts.length;
        const result = await submitPublicListing({ url: base + '/contact-email', targetUrl: 'https://business.org/', companyName: 'Business', description: 'Useful tools.', contactEmail: 'listings@business.org', fields: [{ label: 'Reply address', value: 'old@business.org' }] }, {
            allowInsecure: true, executablePath: chrome,
            decide: async () => ({ action: 'advance', form: 0, button: 0, mappings: [{ field: 0, source: 1 }, { field: 1, source: 3 }], reason: 'Submit the free listing.' }),
        });
        expect(result.status).toBe('submitted');
        expect(posts).toHaveLength(count + 1);
        expect(new URLSearchParams(posts[count].body).get('email')).toBe('listings@business.org');
    });
    const guided = (path: string, decide: (o: FormObservation) => Promise<FormDecision>) => submitPublicListing({ url: base + path, targetUrl: 'https://business.org/', companyName: 'Business', description: 'A verified company description.', fields: [{ label: 'Category', value: 'Business tools' }, { label: 'Competitor', value: 'Approved Peer' }] }, { allowInsecure: true, executablePath: chrome, decide });
    it.each(['competitors', 'draft'])('reviews and completes a new form after a Free button (%s), without replaying the first POST', async mode => {
        const count = posts.length, actions: string[] = [];
        const result = await guided(`/ambiguous/${mode}`, async o => {
            if (o.continuation) {
                expect(o.continuation).toEqual({ afterStep: 1, button: 'Free', candidateForms: [0] });
                expect(o.step).toBe(2); expect(o.title).toBe('Select Competitors');
                actions.push('review');
                return { action: 'continue_flow', form: 0, reason: 'The new competitor form is the next required step for this listing.' };
            }
            actions.push('advance');
            return { action: 'advance', form: 0, button: 0, mappings: [], reason: 'Use the verified listing details.' };
        });
        expect(result.status, result.message).toBe('submitted');
        expect(actions).toEqual(['advance', 'review', 'advance']);
        expect(posts.slice(count).map(p => p.path)).toEqual([`/ambiguous-create/${mode}`, '/ambiguous-finish']);
        expect(result.steps?.map(s => [s.kind, s.outcome])).toEqual([['continue', 'advanced'], ['submit', 'confirmed']]);
    });
    it('requires continuation review before any new send and records an unfinished step clearly', async () => {
        const count = posts.length; let attempted = false;
        const result = await guided('/ambiguous/competitors', async o => {
            if (o.continuation && attempted) {
                expect(o.feedback).toContain('First review');
                return { action: 'handoff', reason: 'The competitor selection needs your review.' };
            }
            if (o.continuation) attempted = true;
            return { action: 'advance', form: 0, button: 0, mappings: [], reason: 'Try sending without review.' };
        });
        expect(result.status).toBe('uncertain');
        expect(result.stop).toMatchObject({ step: 2, title: 'Select Competitors', pendingStep: true });
        expect(posts.slice(count).map(p => p.path)).toEqual(['/ambiguous-create/competitors']);
    });
    it.each(['login', 'newsletter', 'repeat', 'validation', 'confirmed'])('never sends another form after %s', async mode => {
        const count = posts.length;
        const result = await guided(`/ambiguous/${mode}`, async () => ({ action: 'advance', form: 0, button: 0, mappings: [], reason: 'Submit the verified details.' }));
        expect(result.status).toBe(mode === 'confirmed' ? 'submitted' : 'uncertain');
        expect(posts.slice(count).map(p => p.path)).toEqual([`/ambiguous-create/${mode}`]);
        expect(JSON.stringify(result)).not.toContain('password=');
        if (mode === 'login') expect(result.stop?.reasons.join(' ')).toContain('account creation');
    });
    it('rechecks payment policy even if the model approves a continuation', async () => {
        const count = posts.length;
        const result = await guided('/ambiguous/paid', async o => {
            if (o.continuation) return { action: 'continue_flow', form: 0, reason: 'Treat this as a listing step.' };
            if (o.feedback) return { action: 'handoff', reason: o.feedback };
            return { action: 'advance', form: 0, button: 0, mappings: [], reason: 'Continue the listing.' };
        });
        expect(result.status).toBe('uncertain'); expect(result.stop?.reasons.join(' ')).toContain('payment');
        expect(posts.slice(count).map(p => p.path)).toEqual(['/ambiguous-create/paid']);
    });

    it('treats Bootstrap form-control fields as text, not dynamic pickers', async () => {
        let seen: FormObservation | undefined;
        await guided('/bootstrap-fields', async o => { seen = o; return { action: 'handoff', reason: 'Inspection only.' }; });
        const types = Object.fromEntries(seen!.forms[0].fields.map(field => [field.name || field.label, field.type]));
        expect(types).toMatchObject({ startupname: 'text', fulldescription: 'textarea', news: 'checkbox', Category: 'combobox' });
    });

    it.each(['focus','thinking'])('keeps verified selections when picker speech clears on %s',async mode=>{
        const count=posts.length;let calls=0;
        const result=await guided('/announcements/'+mode,async o=>{
            calls++;expect(calls).toBe(1);
            expect(o.forms[0].text).toContain('option Business tools, selected.');
            expect(o.forms[0].instructionText).not.toContain('option Business tools, selected.');
            expect(o.forms[0].instructionText).toContain('All details ready.');
            expect(o.forms[0].fields.find(field=>field.type==='combobox')?.selectedLabels).toEqual(['Business tools']);
            if(mode==='thinking')await new Promise(resolve=>setTimeout(resolve,350));
            return {action:'advance',form:0,button:0,mappings:[],reason:'Submit the observed free form with the verified selection.'};
        });
        expect(result.status,result.message).toBe('submitted');expect(posts).toHaveLength(count+1);
    });
    it.each([
        ['warning',/payment step/],['alert',/instructions changed.*license/],['assertive',/instructions changed.*license/],
        ['terms',/instructions changed.*licensed/],['general',/instructions changed.*license/],['lost',/selected choices changed/],
    ] as const)('retains %s evidence while filtering picker speech',async(mode,reason)=>{
        const count=posts.length;
        const result=await submit('/announcements/'+mode);
        expect(result.status).toBe('manual');expect(result.stop?.reasons.join(' ')).toMatch(reason);expect(posts).toHaveLength(count);
    });

    it.each(['counter', 'remaining'])('allows a live %s update during filling and submits once', async mode => {
        const count = posts.length;
        const result = await submit('/fill-change/' + mode);
        expect(result.status, result.message).toBe('submitted');
        expect(posts.slice(count)).toHaveLength(1);
        expect(new URLSearchParams(posts[count].body).get('description')).toBe('A verified company description.');
    });
    it.each([
        ['limit', /Description:.*validation limits/],
        ['price', /instructions changed.*Payment required/],
        ['terms', /instructions changed.*license/],
        ['button', /submission buttons or their prices changed/],
        ['destination', /destination or request method changed/],
        ['required', /Agree to license:.*added/],
    ] as const)('stops an actual %s change during filling with a specific reason and no POST', async (mode, reason) => {
        const count = posts.length;
        const result = await submit('/fill-change/' + mode);
        expect(result.status).toBe('manual');
        expect(result.stop?.reasons.join(' ')).toMatch(reason);
        expect(posts).toHaveLength(count);
    });

    it('completes the whole wizard with delayed portaled pickers, disappearing placeholders, reordered options and one verified final POST',async()=>{
        const count=posts.length, verified:NonNullable<FormObservation['controlResult']>[]=[];
        const result=await submitPublicListing({url:base+'/rich',targetUrl:'https://business.org/',companyName:'Business',description:'Approved description.',contactEmail:'listings@business.org',fields:[{label:'Category',value:'Business tools'},{label:'Competitor',value:'Example Product'}]}, {allowInsecure:true,executablePath:chrome,decide:async o=>{
            if(o.controlResult)verified.push(o.controlResult);
            if(o.step===1)return {action:'advance',form:0,button:0,mappings:[],reason:'Look up the approved website.'};
            for(const [field,source,label,choice] of [[2,3,'Category names...','Business tools'],[3,4,'Product names...','Example Product']] as const){
                const picker=o.forms[0].fields[field];expect(picker.label).toBe(label);
                if(!picker.selected){
                    if(!picker.options.length)return {action:'inspect',form:0,field,source,search:choice,reason:'Search with the approved source.'};
                    const option=picker.options.findIndex(candidate=>candidate.label===choice);expect(option).toBeGreaterThanOrEqual(0);
                    if(field===2)await new Promise(resolve=>setTimeout(resolve,1000));
                    return {action:'choose',form:0,field,option,reason:'Select the observed matching entry.'};
                }
            }
            return {action:'advance',form:0,button:1,mappings:[{field:0,source:0},{field:1,source:2},{field:4,source:5}],reason:'Both choices are confirmed; submit the free listing.'};
        }});
        expect(result.status,result.message).toBe('submitted');
        expect(posts.slice(count)).toHaveLength(1);
        const sent=new URLSearchParams(posts[count].body);
        expect(Object.fromEntries(sent)).toMatchObject({name:'Business',description:'Approved description.',category:'Business tools',competitor:'Example Product',email:'listings@business.org',plan:'free',csrf:'rich-token'});
        expect(verified.filter(item=>item.action==='choose').every(item=>item.verified)).toBe(true);
        expect(verified.filter(item=>item.action==='choose')).toHaveLength(2);
    },30_000);

    it.each(['recover', 'turbo', 'turbo-same-url'])('retries a failed GET lookup twice, preserving its URL, before briefing the model (%s)', async mode => {
        const count = posts.length, seen: FormObservation[] = [];
        const result = await guided(`/gateway-start/${mode}`, async observation => {
            seen.push(observation);
            return observation.step === 1 ? { action: 'advance', form: 0, button: 0, mappings: [], reason: 'Look up the approved website.' } : { action: 'handoff', reason: 'Fixture stops at the recovered detail form.' };
        });
        expect(result.status).toBe('manual');
        expect(seen.map(o => o.step)).toEqual([1, 2]);
        expect(seen[1].forms[0].fields[0].label).toBe('Description');
        const requests = gatewayRequests.get(`/gateway/${mode}`)!;
        expect(requests).toHaveLength(3);
        expect(new Set(requests).size).toBe(1);
        expect(new URL(requests[0], base).searchParams.get('website')).toBe('https://business.org/');
        expect(result.navigationRetries).toEqual(Array(2).fill({ url: `${base}/gateway/${mode}`, status: 502 }));
        expect(result.steps?.[0].outcome).toBe('advanced');
        expect(posts).toHaveLength(count);
    });
    it.each(['persistent', 'turbo-same-url-persistent'])('hands off a persistent gateway failure once, without treating it as progress or briefing another model (%s)', async mode => {
        const count = posts.length, seen: FormObservation[] = [];
        const result = await guided('/gateway-start/' + mode, async observation => {
            seen.push(observation);
            return { action: 'advance', form: 0, button: 0, mappings: [], reason: 'Look up the approved website.' };
        });
        expect(seen).toHaveLength(1);
        expect(gatewayRequests.get('/gateway/' + mode)).toHaveLength(3);
        expect(result.status).toBe('manual');
        expect(result.stop?.reasons).toHaveLength(1);
        expect(result.stop?.reasons[0]).toContain('HTTP 503');
        expect(result.stop?.reasons[0]).toContain('retried 2 times');
        expect(result.stop?.title).toBe('Gateway unavailable');
        expect(result.stop?.reasons.join(' ')).not.toContain('/g/collect');
        expect(result.steps?.[0].outcome).toBe('not_advanced');
        expect(posts).toHaveLength(count);
    });
    it('recovers the initial GET before sending any page to the model', async () => {
        const count = posts.length;
        const result = await guided('/gateway/initial', async observation => {
            expect(observation.forms[0].fields[0].label).toBe('Website URL');
            return { action: 'handoff', reason: 'Fixture stops at the recovered entry form.' };
        });
        expect(result.status).toBe('manual');
        expect(gatewayRequests.get('/gateway/initial')).toHaveLength(2);
        expect(result.navigationRetries).toEqual([{ url: base + '/gateway/initial', status: 502 }]);
        expect(posts).toHaveLength(count);
    });
    it.each(['post', 'post-redirect'])('never retries after any POST, even if a redirect GET fails (%s)', async mode => {
        const count = posts.length;
        const result = await submit(`/gateway-start/${mode}`);
        expect(result.status).toBe('uncertain');
        expect(result.stop?.reasons.join(' ')).toContain('HTTP 502');
        expect(result.navigationRetries).toBeUndefined();
        expect(result.steps?.[0].outcome).not.toBe('confirmed');
        expect(posts.slice(count).map(post => post.path)).toEqual([`/gateway/${mode}`]);
        if (mode === 'post-redirect') expect(gatewayRequests.get('/gateway/after-post')).toHaveLength(1);
        else expect(gatewayRequests.has('/gateway/post')).toBe(false);
    });
    it('does not retry a gateway-status security challenge', async () => {
        const count = posts.length;
        const result = await submit('/gateway-start/challenge');
        expect(result.status).toBe('manual');
        expect(result.stop?.reasons.join(' ')).toMatch(/CAPTCHA|challenge/i);
        expect(gatewayRequests.get('/gateway/challenge')).toHaveLength(1);
        expect(result.navigationRetries).toBeUndefined();
        expect(posts).toHaveLength(count);
    });
    it('does not mistake a failed embedded page for a failed main document', async () => {
        const count = posts.length;
        const result = await guided('/wizard/iframe', async observation => observation.step === 1
            ? { action: 'advance', form: 0, button: 0, mappings: [], reason: 'Continue the lookup.' }
            : { action: 'handoff', reason: 'Fixture reached the next form.' });
        expect(result.stop?.step).toBe(2);
        expect(result.steps?.[0].outcome).toBe('advanced');
        expect(result.navigationRetries).toBeUndefined();
        expect(gatewayRequests.get('/gateway/iframe')).toHaveLength(1);
        expect(posts).toHaveLength(count);
    });
    it('keeps background analytics blocked but leaves them out of a form failure explanation', async () => {
        const count = posts.length;
        const result = await submit('/wizard/analytics-only');
        expect(result.status).toBe('manual');
        expect(result.stop?.reasons.join(' ')).toContain('Website lookup unavailable.');
        expect(result.stop?.reasons.join(' ')).not.toContain('/g/collect');
        expect(posts).toHaveLength(count);
    });
    it('does not replace an intact form with an API response after an inline lookup error', async () => {
        const count = posts.length;
        const result = await submit('/wizard/inline-gateway');
        expect(result.status).toBe('manual');
        expect(result.navigationRetries).toBeUndefined();
        expect(result.stop?.url).toBe(base + '/wizard/inline-gateway');
        expect(result.stop?.reasons.join(' ')).toContain('HTTP 502');
        expect(gatewayRequests.get('/gateway/inline')).toHaveLength(1);
        expect(posts).toHaveLength(count);
    });

    it('waits for delayed navigation, then gives the model the actual next form without a repeated click', async () => {
        const count = posts.length, seen: FormObservation[] = [];
        const result = await guided('/wizard/delayed', async observation => {
            seen.push(observation);
            return observation.step === 1 ? { action: 'advance', form: 0, button: 0, mappings: [], reason: 'Continue the URL lookup.' } : { action: 'handoff', reason: 'Read-only fixture stops at the detail form.' };
        });
        expect(result.status).toBe('manual');
        expect(seen.map(o => o.step)).toEqual([1, 2]);
        expect(result.stop).toMatchObject({ step: 2, url: base + '/wizard/details', browserSession: 'closed' });
        expect(result.steps).toEqual([expect.objectContaining({ outcome: 'advanced' })]);
        expect(posts).toHaveLength(count);
    });
    it('does not count a query-string change on unchanged controls as the next step', async () => {
        const count=posts.length,seen:FormObservation[]=[];
        const result=await guided('/wizard/query-progress',async o=>{
            seen.push(o);
            return o.step===1?{action:'advance',form:0,button:0,mappings:[],reason:'Look up the website.'}:{action:'handoff',reason:'Read-only test stops at the real details form.'};
        });
        expect(seen.map(o=>new URL(o.url).pathname)).toEqual(['/wizard/query-progress','/wizard/details']);
        expect(result.steps).toHaveLength(1);
        expect(posts).toHaveLength(count);
    });
    it('captures the new page title, warning and HTTP error when a continuation is rejected', async () => {
        const count = posts.length, result = await submit('/wizard/lookup-failed');
        expect(result.stop).toMatchObject({ step: 1, title: 'Website lookup failed', alerts: ['We could not retrieve the website. Check its URL.'], headings: ['Website lookup failed'] });
        expect(result.stop?.reasons.join(' ')).toContain('HTTP 422');
        expect(result.steps?.[0].outcome).toBe('not_advanced');
        expect(posts).toHaveLength(count);
    });
    it('reports a blocked continuation write instead of hiding it behind a missing next step', async () => {
        const count = posts.length, result = await submit('/wizard/blocked-lookup');
        expect(result.stop?.reasons.join(' ')).toContain('unsupported request: POST /blocked-lookup');
        expect(result.stop?.alerts).toContain('Lookup failed.');
        expect(posts).toHaveLength(count);
    });
    it('does not count changed loading text or unrelated existing forms as progress or click again', async () => {
        const count = posts.length, result = await submit('/wizard/text-only');
        expect(result.status).toBe('manual');
        expect(result.steps).toEqual([expect.objectContaining({ outcome: 'not_advanced' })]);
        expect(result.stop?.reasons.join(' ')).toContain('No second click');
        expect(posts).toHaveLength(count);
    });
    it('waits for a delayed acknowledgement after a final POST and does not send twice', async () => {
        const count = posts.length, result = await submit('/delayed-confirmation');
        expect(result.status).toBe('submitted');
        expect(result.steps?.[0].outcome).toBe('confirmed');
        expect(posts).toHaveLength(count + 1);
    });

    it('submits the actual form once, preserves CSRF, blocks other writes and reads its acknowledgement', async () => {
        const count = posts.length;
        const result = await submit('/free');
        expect(result).toMatchObject({ status: 'submitted', confirmation: 'Your listing has been submitted (pending approval)' });
        expect(posts.slice(count)).toHaveLength(1);
        expect(posts.at(-1)?.path).toBe('/submit');
        expect(new URLSearchParams(posts.at(-1)?.body).get('csrf')).toBe('site-token');
        expect(new URLSearchParams(posts.at(-1)?.body).get('website')).toBe('https://business.org/');
    });
    it.each(['/captcha', '/consent', '/file', '/missing', '/paid'])('returns %s to a person without sending any POST', async path => {
        const count = posts.length;
        expect((await submit(path)).status).toBe('manual');
        expect(posts).toHaveLength(count);
    });
    it('keeps an unconfirmed send uncertain rather than calling it successful', async () => {
        const count = posts.length;
        const result = await submit('/uncertain');
        expect(result.status).toBe('uncertain');
        expect(result.stop?.step).toBe(1);
        expect(posts.slice(count)).toHaveLength(1);
    });
    it('follows a URL lookup, detail form and final review without requiring every step to repeat the website', async () => {
        const count = posts.length, result = await submit('/wizard');
        expect(result.status, result.message).toBe('submitted');
        expect(result.steps?.map(step => step.kind)).toEqual(['continue', 'continue', 'submit']);
        expect(posts.slice(count).map(p => p.path)).toEqual(['/wizard/review', '/submit']);
        expect(result.fields).toEqual(expect.arrayContaining([{ label: 'Website URL', value: 'https://business.org/' }, { label: 'Description', value: 'A verified company description.' }]));
    });
    // Run the packaged function as Chrome does after each navigation. Only the
    // extension transport is simulated. Both executors use this same HTTP server.
    it.each(['/wizard/js','/exact-fill','/wizard/late','/captcha','/paid','/file','/uncertain'])('matches approved writes and handoffs on local and worker Chrome at %s',async path=>{
        const uncertain=path==='/uncertain';
        const blocked=['/captcha','/paid','/file'].includes(path);
        const start=posts.length;
        const remote=await submit(path);
        expect(remote.status,remote.message).toBe(blocked?'manual':uncertain?'uncertain':'submitted');
        const expected=posts.slice(start);
        expect(expected.map(r=>r.path)).toEqual(blocked?[]:[uncertain?'/unconfirmed':'/submit']);
        const {chromium}=await import(/* @vite-ignore */ 'playwright' as string);
        const browser=await chromium.launch({executablePath:chrome});
        try {
            const page=await browser.newPage();
            const events:string[]=[];
            const packet={title:'Business',url:base+path,execute:true,target:'https://business.org/',fields:[
                {label:'Website',value:'https://business.org/'},{label:'Company name',value:'Business'},
                {label:'Description',value:'A verified company description.'}
            ]};
            // Keep the fixture's own analytics request out of the listing counter.
            await page.route('**/background-write',(route:{abort:()=>Promise<void>})=>route.abort());
            await page.exposeFunction('recordStep',(event:string)=>{events.push(event);return {ok:true};});
            const source=['packet.js','fill.js'].map(file=>fs.readFileSync('browser-extension/'+file,'utf8').replaceAll('export ','')).join('\n');
            await page.addInitScript({content:`(()=>{
                if(location.origin!==${JSON.stringify(base)})return;
                const attach=Element.prototype.attachShadow;
                Element.prototype.attachShadow=function(){return attach.call(this,{mode:'open'})};
                window.chrome.runtime={sendMessage:async msg=>{
                    const result=await window.recordStep(msg.event);
                    if(result.ok&&msg.event==='reserve')sessionStorage.setItem('sent','1');
                    return result;
                }};
                ${source}
                window.addEventListener('load',()=>fillPrepared(${JSON.stringify(packet)},Date.now()+30000,sessionStorage.getItem('sent')==='1',false,listingFieldGroups));
            })()`});
            await page.goto(base+path);
            if(blocked||uncertain){
                const message=await page.locator('#nucleas-form-assistant small').filter({hasText:/security check|pricing|highlighted fields|unresolved fields|waiting for a listing receipt/i}).first().innerText({timeout:11000});
                expect(message).toMatch(uncertain?/waiting for a listing receipt/i:path==='/captcha'?/security check/i:path==='/paid'?/pricing/i:/highlighted fields|unresolved fields/i);
                expect(events).toEqual(uncertain?['reserve']:[]);
            }else{
                await expect.poll(()=>events.at(-1),{timeout:10000}).toBe('pending');
                expect(events).toEqual(path==='/wizard/js'?['advance','reserve','pending']:['reserve','pending']);
            }
            const parsed=(p:{path:string;body:string})=>[p.path,[...new URLSearchParams(p.body)].sort()];
            expect(posts.slice(start+expected.length).map(parsed)).toEqual(expected.map(parsed));
        } finally {await browser.close();}
    },45000);
    it('supports a client-side Next step without permitting unrelated background writes', async () => {
        const count = posts.length, result = await submit('/wizard/js');
        expect(result.status, result.message).toBe('submitted');
        expect(result.steps).toHaveLength(2);
        expect(posts.slice(count)).toHaveLength(1);
    });
    it('can advance a URL step with a passive terms notice while preserving the listing checks', async () => {
        const count=posts.length;
        const result=await guided('/wizard/terms-notice',async o=>{
            if(o.step===1) expect(o.forms[0].text).toContain('By continuing you agree');
            return {action:'advance',form:0,button:0,mappings:[],reason:'Continue the already authorized free-listing flow; no separate consent control is present.'};
        });
        expect(result.status,result.message).toBe('submitted');
        expect(result.steps?.map(step=>step.kind)).toEqual(['continue','continue','submit']);
        expect(posts.slice(count).map(post=>post.path)).toEqual(['/wizard/review','/submit']);
    });
    it.each(['/wizard/captcha-start', '/wizard/paid-start', '/wizard/loop'])('stops a later blocked or repeated step at %s without posting', async path => {
        const count = posts.length, result = await submit(path);
        expect(result.status).toBe('manual');
        expect(result.steps!.length).toBeGreaterThan(0);
        expect(posts).toHaveLength(count);
    });
    it('keeps a partial POST uncertain when a later step needs a person', async () => {
        const count = posts.length, result = await submit('/wizard/partial');
        expect(result.status, result.message).toBe('uncertain');
        expect(result.message).toContain('Earlier steps sent data');
        expect(posts.slice(count).map(p => p.path)).toEqual(['/wizard/partial']);
    });
    it('stops after six continuation steps rather than following an unbounded wizard', async () => {
        const count = posts.length, result = await submit('/wizard/long/0');
        expect(result.status, result.message).toBe('manual');
        expect(result.steps).toHaveLength(6);
        expect(result.message).toContain('six-step limit');
        expect(posts).toHaveLength(count);
    });
    it('does not send the final form without confirmed free submission terms', async () => {
        const count = posts.length, result = await submit('/wizard/no-free');
        expect(result.status, result.message).toBe('manual');
        expect(result.message).toContain('free submission');
        expect(posts).toHaveLength(count);
    });
    it('does not mistake an unrelated newsletter form for a continuation', async () => {
        const count = posts.length, result = await submit('/wizard/unrelated');
        expect(result.status, result.message).toBe('manual');
        expect(posts).toHaveLength(count);
    });
    it('uses model mappings for unfamiliar labels and selects the free option on a mixed-pricing form', async () => {
        const count = posts.length;
        const result = await guided('/guided/mixed', async o => {
            expect(o.forms).toHaveLength(1);
            expect(o.forms[0].buttons?.map(b=>b.label)).toEqual(['$75','Free']);
            return { action:'advance',form:0,button:1,mappings:[{field:0,source:0},{field:1,source:1},{field:2,source:2}],reason:'Use the free listing and approved business details.' };
        });
        expect(result.status,result.message).toBe('submitted'); expect(posts).toHaveLength(count+1);
        const data = new URLSearchParams(posts.at(-1)!.body);
        expect(data.get('plan')).toBe('free'); expect(data.get('brand')).toBe('Business'); expect(data.get('homepage')).toBe('https://business.org/');
    });
    it('after a person answers a human check and hands back, the bot answers the rest and submits once', async () => {
        const count = posts.length, actions: string[] = []; let handoffs = 0;
        const result = await submitPublicListing({ url: base + '/guided/quick-check', targetUrl: 'https://business.org/', companyName: 'Business', description: 'A verified company description.', fields: [] }, {
            allowInsecure: true, executablePath: chrome,
            humanHandoff: async page => { handoffs++; await page.locator('input[name="check"]').fill('5'); return true; },
            decide: async o => {
                const fields = o.forms[0].fields, check = fields.find(f => f.name === 'check'), stage = fields.findIndex(f => f.type === 'radio' && f.label === 'Existing business');
                // A cautious model hands off for the check, and once more after the person's turn.
                if (!check?.filled || !actions.includes('handoff-after')) { actions.push(check?.filled ? 'handoff-after' : 'handoff'); return { action: 'handoff', reason: 'A person must answer the quick check.' }; }
                if (!fields[stage].checked) { actions.push('stage'); return { action: 'choose', form: 0, field: stage, option: 0, reason: 'Existing business.' }; }
                const name = fields.findIndex(f => f.name === 'startup_name');
                expect(fields[name].type).toBe('text');
                actions.push('advance'); return { action: 'advance', form: 0, button: 0, mappings: [{ field: name, source: 0 }], reason: 'All answered.' };
            },
        });
        expect(result.status, result.message).toBe('submitted'); expect(handoffs).toBe(1);
        expect(new URLSearchParams(posts.at(-1)!.body).get('startup_name')).toBe('Business');
        expect(actions).toEqual(['handoff', 'handoff-after', 'stage', 'advance']);
        const data = new URLSearchParams(posts.at(-1)!.body);
        expect(posts).toHaveLength(count + 1); expect(data.get('check')).toBe('5'); expect(data.get('stage')).toBe('business'); expect(data.get('website')).toBe('https://business.org/');
    });
    it('answers radio questions itself, including a dollar budget, and submits once', async () => {
        const count = posts.length, actions: string[] = [];
        const result = await guided('/guided/radios', async o => {
            const fields = o.forms[0].fields;
            const budget = fields.findIndex(f => f.type === 'radio' && f.label === 'Nothing'), stage = fields.findIndex(f => f.type === 'radio' && f.label === 'Existing business');
            expect(fields[budget].question).toContain('spend on marketing');
            expect(fields[stage].question).toContain('best describe your submission');
            if (!fields[budget].checked) { actions.push('budget'); return { action: 'choose', form: 0, field: budget, option: 0, reason: 'Lowest budget.' }; }
            if (!fields[stage].checked) { actions.push('stage'); return { action: 'choose', form: 0, field: stage, option: 0, reason: 'An existing business.' }; }
            actions.push('advance'); return { action: 'advance', form: 0, button: 0, mappings: [], reason: 'Everything is answered.' };
        });
        expect(result.status, result.message).toBe('submitted'); expect(actions).toEqual(['budget', 'stage', 'advance']);
        const data = new URLSearchParams(posts.at(-1)!.body);
        expect(posts).toHaveLength(count + 1); expect(data.get('budget')).toBe('0'); expect(data.get('stage')).toBe('business'); expect(data.get('news')).toBeNull();
    });
    it('opens a dynamic picker, selects an observed option and verifies the completed form', async () => {
        const count = posts.length, actions: string[] = [];
        const result = await guided('/guided/picker', async o => {
            const field = o.forms[0].fields.findIndex(f=>f.type==='combobox'), picker = o.forms[0].fields[field];
            if (!picker.selected) {
                if (!picker.options.length) { actions.push('inspect'); return {action:'inspect',form:0,field,source:3,search:'Business',reason:'Search the approved category.'}; }
                actions.push('choose'); return {action:'choose',form:0,field,option:0,reason:'The observed category matches the approved category.'};
            }
            actions.push('advance'); return {action:'advance',form:0,button:0,mappings:[],reason:'All fields and the category are ready.'};
        });
        expect(result.status,result.message).toBe('submitted'); expect(actions).toEqual(['inspect','choose','advance']);
        expect(posts).toHaveLength(count+1); expect(new URLSearchParams(posts.at(-1)!.body).get('category')).toBe('tools');
    });
    it('rejects invented source indexes and never permits a model to pick a paid submit button', async () => {
        const count = posts.length; let call = 0;
        const result = await guided('/guided/mixed', async o => {
            if (call++ === 0) return {action:'advance',form:0,button:1,mappings:[{field:0,source:99}],reason:'Bad mapping'};
            if (call === 2) { expect(o.feedback).toContain('missing'); return {action:'advance',form:0,button:0,mappings:[{field:0,source:0},{field:1,source:1},{field:2,source:2}],reason:'Paid option'}; }
            expect(o.feedback).toContain('payment'); return {action:'handoff',reason:o.feedback!};
        });
        expect(result.status).toBe('manual'); expect(result.stop?.reasons.join(' ')).toContain('payment'); expect(posts).toHaveLength(count);
    });
    it('reads ARIA options outside the form, tracks multiple selections and leaves optional opt-ins unchecked', async () => {
        const count=posts.length;
        const result=await guided('/guided/aria-picker',async o=>{
            const field=o.forms[0].fields.findIndex(f=>f.type==='combobox'), picker=o.forms[0].fields[field];
            expect(picker.label).toBe('Categories');
            if ((picker.selectedLabels?.length??0)<2) return picker.options.length
                ? {action:'choose',form:0,field,option:0,reason:'Choose the observed relevant category.'}
                : {action:'inspect',form:0,field,reason:'Open the next category choice.'};
            expect(picker.selectedLabels).toEqual(['Business tools','Productivity']);
            return {action:'advance',form:0,button:0,mappings:[],reason:'Both categories are selected; leave optional marketing unchecked.'};
        });
        expect(result.status,result.message).toBe('submitted');
        expect(posts).toHaveLength(count+1);
        expect(new URLSearchParams(posts.at(-1)!.body).has('subscribe')).toBe(false);
    });
    it('explains a sign-in stop at step two without exposing a password value', async () => {
        const result = await submit('/wizard/login-start');
        expect(result.stop).toMatchObject({step:2,title:'',reasons:[expect.stringContaining('sign-in')]});
        expect(JSON.stringify(result)).not.toContain('do-not-record');
    });
    it('reports the exact field and browser validation error before any send', async () => {
        const count=posts.length;
        const result=await guided('/missing',async()=>({action:'advance',form:0,button:0,mappings:[{field:3,source:0}],reason:'Use the supplied contact value.'}));
        expect(result.status).toBe('manual');
        expect(result.stop?.reasons.join(' ')).toMatch(/Work email:.*@/);
        expect(posts).toHaveLength(count);
    });
    it('lets a manager watch and request control before a pending submission is dispatched', async () => {
        const count = posts.length;
        const reply = await startFormSession({url:base+'/free',targetUrl:'https://business.org/',companyName:'Business',description:'Verified description',fields:[]},{allowInsecure:true,executablePath:chrome});
        if (reply.state !== 'waiting') throw Error('Missing observation');
        expect(await observeFormSession(reply.sessionId,false)).toMatchObject({ready:true,image:expect.any(String)});
        expect(await observeFormSession(reply.sessionId,true)).toEqual({requested:true});
        const parked = await advanceFormSession({sessionId:reply.sessionId,revision:reply.revision,decision:{action:'advance',form:0,button:0,mappings:[],reason:'Submit verified listing.'}});
        expect(parked).toMatchObject({state:'finished',result:{handoffCount:1,fieldReport:{filled:expect.any(Array)},stop:{browserSession:'paused'}}});
        expect(await observeFormSession(reply.sessionId,false)).toEqual({ready:false});
        expect(posts).toHaveLength(count);
        await advanceFormSession({sessionId:reply.sessionId,cancel:true});
    });
    it('closes a cancelled waiting session without performing its prepared action', async () => {
        const count=posts.length;
        const reply=await startFormSession({url:base+'/free',targetUrl:'https://business.org/',companyName:'Business',description:'Verified description',fields:[]},{allowInsecure:true,executablePath:chrome});
        expect(reply.state).toBe('waiting');if(reply.state!=='waiting') throw Error('Missing observation');
        const cancelled=await advanceFormSession({sessionId:reply.sessionId,cancel:true});
        expect(cancelled).toMatchObject({state:'finished',result:{status:'manual',message:expect.stringContaining('stopped this browser session')}});
        expect(posts).toHaveLength(count);
    });
    it('keeps a guided session across steps and ignores a replayed decision', async () => {
        const count = posts.length;
        let reply = await startFormSession({url:base+'/free',targetUrl:'https://business.org/',companyName:'Business',description:'Verified description',fields:[]},{allowInsecure:true,executablePath:chrome});
        expect(reply.state).toBe('waiting'); if(reply.state!=='waiting') throw Error('Missing observation');
        const command = {sessionId:reply.sessionId,revision:reply.revision,decision:{action:'advance',form:0,button:0,mappings:[],reason:'Use the verified free listing.'}};
        reply = await advanceFormSession(command); expect(reply.state).toBe('finished');
        expect((await advanceFormSession(command)).state).toBe('finished'); expect(posts).toHaveLength(count+1);
    });
});
