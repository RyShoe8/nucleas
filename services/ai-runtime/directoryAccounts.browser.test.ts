import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import http from 'node:http';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import { submitPublicListing } from './publicSubmission';
import type { AccountSecret } from '../../src/lib/submissions/accountFlow';
import type { FormDecision, FormObservation } from '../../src/lib/submissions/formAgent';
const chrome=process.env.TEST_CHROME_PATH;
let available=Boolean(chrome&&fs.existsSync(chrome));
try{await import(/* @vite-ignore */ 'playwright' as string);}catch{available=false;}
describe.skipIf(!available)('directory account browser flow',()=>{
    let server:http.Server,base:string;
    const posts:{path:string;body:string}[]=[];
    const lookups:string[]=[];
    const password='N9!FixtureOnlyLongPassword123456789';
    const listing='<h1>Submit your website</h1><form method="post" action="/submit"><p>Free listing.</p><label>Website<input name="website" type="url" required></label><button>Submit listing</button></form>';
    beforeAll(async()=>{
        server=http.createServer((req,res)=>{
            res.setHeader('Content-Type','text/html');
            const path=new URL(req.url!,'http://fixture').pathname;
            const login=path==='/login';
            if(req.method==='GET'&&(path==='/lookup-entry'||path==='/captcha-lookup-entry')){
                const notice=new URL(req.url!,'http://fixture').searchParams.has('blocked')?'<div class="notice notice--warning">Please register to submit more than one product.</div>':'';
                res.end(`<h1>Submit a product</h1>${notice}<a href="${path.startsWith('/captcha')?'/captcha':'/listing'}">Register</a><form method="get" action="${path.startsWith('/captcha')?'/captcha-lookup':'/lookup'}"><label>Website URL<input name="url" type="url"></label><button>Continue</button></form>`);return;
            }
            if(req.method==='GET'&&(path==='/lookup'||path==='/captcha-lookup')){
                lookups.push(req.headers.cookie?.includes('directory_session=verified')?'authenticated':'anonymous');
                if(req.headers.cookie?.includes('directory_session=verified'))res.end('<a href="/logout">Sign out</a>'+listing);
                else{res.writeHead(302,{Location:path+'-entry?blocked=1'});res.end();}return;
            }
            if(req.method==='GET'&&path==='/gate'){
                if(req.headers.cookie?.includes('directory_session=verified'))res.end('<a href="/logout">Sign out</a>'+listing);
                else res.end('<h1>Sign in to submit a listing</h1><a href="/listing">Create account</a>');
                return;
            }
            if(req.method==='GET'&&path==='/partial') {res.end(listing.replace('action="/submit"','action="/save-partial"'));return;}
            if(req.method==='GET'&&(path==='/listing'||path==='/code'||path==='/login'||path==='/terms'||path==='/captcha')){
                if(req.headers.cookie?.includes('directory_session=verified')){res.end('<a href="/logout">Sign out</a>'+listing);return;}
                const extra=path==='/terms'?'<label><input name="terms" type="checkbox" required>I agree to the terms</label>':path==='/captcha'?'<div class="g-recaptcha">Verify</div>':'';
                res.end(`<h1>${login?'Sign in':'Create account'}</h1><form method="post" action="${login?'/signin':path==='/code'?'/register-code':'/register'}"><label>Email<input name="email" type="email" required></label><label>Password<input name="password" type="password" required></label>${login?'':'<label>Confirm password<input name="confirmation" type="password" required></label>'}${extra}<button>${login?'Sign in':'Create account'}</button></form>`);return;
            }
            if(req.method==='GET'&&path==='/check') {res.end('<h1>Check your email to verify your account</h1>');return;}
            if(req.method==='GET'&&path==='/check-code') {res.end('<h1>Enter your email verification code</h1><form method="post" action="/verify-code"><label>Verification code<input name="code" required maxlength="6"></label><button>Verify email</button></form>');return;}
            if(req.method==='GET'&&path==='/verify') {res.setHeader('Set-Cookie','directory_session=verified; Path=/; HttpOnly');res.end('<h1>Your email has been verified</h1>'+(req.headers.cookie?.includes('draft=saved')?'<p>Your listing has been submitted for review.</p>':''));return;}
            if(req.method==='POST'){
                let body='';req.on('data',chunk=>body+=chunk);req.on('end',()=>{
                    posts.push({path,body});
                    if(path==='/save-partial'){res.setHeader('Set-Cookie','draft=saved; Path=/; HttpOnly');res.end('<h1>Check your email to verify your account</h1>');return;}
                    if(path==='/register'||path==='/register-code'){res.writeHead(303,{Location:path==='/register'?'/check':'/check-code'});res.end();return;}
                    if(path==='/verify-code'||path==='/signin'){res.setHeader('Set-Cookie','directory_session=verified; Path=/; HttpOnly');res.end(`<h1>${path==='/verify-code'?'Your email has been verified':'Welcome back'}</h1><a href="/logout">Sign out</a>`);return;}
                    res.end('<h1>Your listing has been submitted for review.</h1>');
                });return;
            }
            res.end('<h1>Unavailable</h1>');
        });
        await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
        base=`http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });
    afterAll(async()=>{await new Promise<void>(resolve=>server.close(()=>resolve()));});
    async function run(path:string,decide?:(o:FormObservation)=>Promise<FormDecision|undefined>){
        let secret:AccountSecret|undefined;
        const observed:FormObservation[]=[];
        const result=await submitPublicListing({url:base+path,targetUrl:'https://company.example/',companyName:'Company',description:'Approved copy',contactEmail:'listings@company.example',accountAccess:true,fields:[]},{allowInsecure:true,executablePath:chrome,
            takeAccountSecret:()=>{const current=secret;secret=undefined;return current;},
            decide:async o=>{
                observed.push(o);
                const override=await decide?.(o);if(override)return override;
                if((!o.forms.length||o.account?.required)&&o.account?.links.length)return {action:'open_account',link:0,reason:'Open the required observed registration.'};
                if(o.account?.verificationPending){
                    if(path==='/code'){secret={verification:{kind:'code',code:'482913'}};return {action:'verify_account',form:0,field:0,button:0,reason:'Use the emailed code.'};}
                    secret={verification:{kind:'link',url:base+'/verify?token=fixture-verification-token'}};
                    return {action:'verify_account',reason:'Verify through the connected inbox.'};
                }
                if(o.forms[0]?.fields.some(f=>f.type==='password')){
                    secret={credentials:{email:'listings@company.example',password}};
                    return {action:'account',mode:path==='/login'?'sign_in':'register',form:0,button:0,reason:'Use the managed account.'};
                }
                return {action:'advance',form:0,button:0,mappings:[],reason:'Complete the listing after account access.'};
            },
        });
        const serialized=JSON.stringify({result,observed});
        for(const value of [password,'fixture-verification-token','482913'])expect(serialized).not.toContain(value);
        return result;
    }
    it.each(['/listing','/code'])('registers, verifies and completes the listing in one session (%s)',async path=>{
        const start=posts.length,result=await run(path);
        expect(result.status,result.message).toBe('submitted');
        expect(result.account).toMatchObject({email:'listings@company.example',status:'verified',passwordManaged:true});
        const sent=posts.slice(start);expect(sent.map(p=>p.path)).toEqual(path==='/code'?['/register-code','/verify-code','/submit']:['/register','/submit']);
        const values=new URLSearchParams(sent[0].body);expect(values.get('email')).toBe('listings@company.example');expect(values.get('password')).toBe(password);expect(values.get('confirmation')).toBe(password);
    });
    it('reuses stored sign-in without registering another account',async()=>{
        const start=posts.length,result=await run('/login');
        expect(result.status,result.message).toBe('submitted');expect(result.account?.status).toBe('signed_in');
        expect(posts.slice(start).map(p=>p.path)).toEqual(['/signin','/submit']);
    });
    it.each(['/terms','/captcha'])('keeps required human checks in %s',async path=>{
        const start=posts.length,result=await run(path);
        expect(result.status).toBe('manual');expect(posts).toHaveLength(start);
    });
    it('does not treat an account verification prompt as a listing receipt',async()=>{
        const start=posts.length;
        const result=await run('/listing',async o=>o.account?.verificationPending?{action:'handoff',reason:'Verification email has not arrived.'}:undefined);
        expect(result.status).toBe('manual');expect(result.confirmation).toBeUndefined();
        expect(result.account?.status).toBe('verification_pending');expect(result.message).toContain('no listing was sent');
        expect(posts.slice(start).map(p=>p.path)).toEqual(['/register']);
    });
    it('follows an observed registration link and returns to the original listing entry',async()=>{
        const start=posts.length,result=await run('/gate');
        expect(result.status,result.message).toBe('submitted');
        expect(posts.slice(start).map(p=>p.path)).toEqual(['/register','/submit']);
    });
    it('handles an account notice outside an unchanged lookup form, then resumes the GET only after verified access',async()=>{
        const start=posts.length,lookupStart=lookups.length,observed:FormObservation[]=[];
        const result=await run('/lookup-entry',async o=>{observed.push(o);return undefined;});
        expect(result.status,result.message).toBe('submitted');
        expect(observed.find(o=>o.account?.required)?.alerts).toContain('Please register to submit more than one product.');
        expect(observed.find(o=>o.account?.required)?.account?.requirement).toBe('Please register to submit more than one product.');
        expect(lookups.slice(lookupStart)).toEqual(['anonymous','authenticated']);
        expect(posts.slice(start).map(p=>p.path)).toEqual(['/register','/submit']);
        expect(result.steps?.[0].outcome).toBe('not_advanced');
    },40000);
    it('reports the actual CAPTCHA on the required account page without creating an account or a listing',async()=>{
        const start=posts.length,lookupStart=lookups.length,result=await run('/captcha-lookup-entry');
        expect(result.status).toBe('manual');
        expect(result.stop?.url).toBe(base+'/captcha');
        expect(result.stop?.reasons.join(' ')).toContain('CAPTCHA');
        expect(result.confirmation).toBeUndefined();
        expect(lookups.slice(lookupStart)).toEqual(['anonymous']);
        expect(posts).toHaveLength(start);
    });
    it('rejects a model trying to repeat the lookup while registration is still required',async()=>{
        const start=posts.length,lookupStart=lookups.length;
        const result=await run('/lookup-entry',async o=>{
            if(o.feedback?.startsWith('The directory requires'))return {action:'handoff',reason:o.feedback};
            if(o.account?.required)return {action:'advance',form:0,button:0,mappings:[],reason:'Try the lookup again.'};
        });
        expect(result.status).toBe('manual');
        expect(result.message).toContain('do not repeat');
        expect(lookups.slice(lookupStart)).toEqual(['anonymous']);
        expect(posts).toHaveLength(start);
    });
    it('explains the registration requirement when no connected submission account is available',async()=>{
        const start=posts.length,lookupStart=lookups.length;
        const result=await submitPublicListing({url:base+'/lookup-entry',targetUrl:'https://company.example/',companyName:'Company',description:'Approved copy',fields:[]},{allowInsecure:true,executablePath:chrome});
        expect(result.status).toBe('manual');
        expect(result.stop?.reasons).toContain('Please register to submit more than one product.');
        expect(result.steps?.[0].outcome).toBe('not_advanced');
        expect(lookups.slice(lookupStart)).toEqual(['anonymous']);
        expect(posts).toHaveLength(start);
    });
    it('confirms an existing partial listing through verification without starting a duplicate',async()=>{
        const start=posts.length,result=await run('/partial');
        expect(result.status,result.message).toBe('submitted');expect(result.account?.status).toBe('verified');
        expect(posts.slice(start).map(p=>p.path)).toEqual(['/save-partial']);
    });
});
