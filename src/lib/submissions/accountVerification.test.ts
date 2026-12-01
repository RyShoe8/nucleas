import { expect, it } from 'vitest';
import { verificationFromMessage } from './accountVerification';
import type { GmailMessage } from '@/lib/mail/gmailParse';
const scope={origin:'https://directory.example',email:'listing@company.example'};
const since=Date.now()-60000;
function message(overrides: {from?:string;to?:string;subject?:string;body?:string;auth?:string;date?:number}={}):GmailMessage {
    return {id:'mail1',threadId:'thread1',internalDate:String(overrides.date??Date.now()),payload:{mimeType:'text/html',headers:[
        {name:'From',value:overrides.from??'accounts@directory.example'},
        {name:'To',value:overrides.to??scope.email},
        {name:'Subject',value:overrides.subject??'Verify your email'},
        {name:'Authentication-Results',value:overrides.auth??'mx.google.com; dmarc=pass header.from=directory.example; dkim=pass'},
    ],body:{data:Buffer.from(overrides.body??'<a href="https://directory.example/confirm?token=secret">Verify email</a>').toString('base64url')}}};
}
it('extracts one verified link or code without exposing the email to a model',()=>{
    expect(verificationFromMessage(message(),scope,since,'link')).toEqual({kind:'link',url:'https://directory.example/confirm?token=secret'});
    expect(verificationFromMessage(message({body:'<p>Your verification code: 482913</p>'}),scope,since,'code')).toEqual({kind:'code',code:'482913'});
});
it.each([
    {from:'attacker@evil.example'}, {to:'other@company.example'}, {date:since-1},
    {auth:'mx.google.com; dmarc=fail header.from=directory.example'},
    {auth:'evil.example; dmarc=pass header.from=directory.example'},
    {subject:'Reset your password'}, {subject:'Invitation to join'},
    {body:'<a href="https://evil.example/confirm?token=secret">Verify</a>'},
    {body:'<a href="https://directory.example/reset-password?token=secret">Verify</a>'},
    {body:'<a href="https://directory.example/confirm?token=a">Verify</a><a href="https://directory.example/confirm?token=b">Verify</a>'},
])('rejects mismatched, stale, unauthenticated or ambiguous email: %j',overrides=>{
    expect(verificationFromMessage(message(overrides),scope,since,'link')).toBeNull();
});
