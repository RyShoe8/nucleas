import { describe, expect, it } from 'vitest';
import { humanAccountActions, isBackgroundCollectionRequest } from './publicSubmission';
import type { PublicForm } from '../../src/lib/submissions/publicForm';

describe('human account writes',()=>{
    const form:PublicForm={selector:'form',action:'https://directory.example/register',method:'post',button:'submit',text:'Create account',blocked:[],fields:[
        {label:'Email',name:'email',type:'email',required:true,selector:'email',options:[]},
        {label:'Password',name:'password',type:'password',required:true,selector:'password',options:[]},
    ],buttons:[{label:'Create account',selector:'submit',action:'https://directory.example/register',method:'post',step:'submit'}]};
    it('recognizes an observed account-only action',()=>expect([...humanAccountActions([form])]).toEqual([form.action]));
    it('does not classify a combined registration and listing form as account-only',()=>{
        const combined={...form,fields:[...form.fields,{label:'Website',name:'website',type:'url',required:true,selector:'url',options:[]}]};
        expect(humanAccountActions([combined]).size).toBe(0);
        expect(humanAccountActions([form,combined]).size).toBe(0);
    });
    it('treats optional profile fields on a sign-up form as account-only (unita.co)',()=>{
        const profile={...form,fields:[...form.fields,
            {label:'Community Name',name:'display_name',type:'text',required:false,selector:'display',options:[]},
            {label:'Community Rol/Position',name:'description',type:'textarea',required:false,selector:'description',options:[]},
            {label:'',name:'url',type:'url',required:false,selector:'url',options:[]}]};
        expect([...humanAccountActions([profile])]).toEqual([form.action]);
        expect(humanAccountActions([{...profile,fields:[...profile.fields,{label:'Listing category',name:'category',type:'text',required:false,selector:'cat',options:[]}]}]).size).toBe(0);
    });
    it('does not infer account activity from a URL alone',()=>{
        expect(humanAccountActions([{...form,buttons:[{...form.buttons![0],label:'Submit listing'}]}]).size).toBe(0);
    });
});

describe('submission network diagnostics', () => {
    const page = 'https://directory.example/submit', action = 'https://directory.example/new';
    it.each([
        'https://www.google.com/g/collect',
        'https://www.google-analytics.com/g/collect',
        'https://region1.google-analytics.com/g/collect',
        'https://www.googletagmanager.com/j/collect',
        'https://directory.example/g/collect',
    ])('identifies background collection noise at %s', url => {
        expect(isBackgroundCollectionRequest(url, page, action)).toBe(true);
    });
    it.each([
        'https://unknown.example/g/collect',
        'https://notgoogle.com/g/collect',
        'https://google.com.example/g/collect',
        'https://www.google.com/submission',
        'https://directory.example/collect',
    ])('keeps unsupported writes visible at %s', url => {
        expect(isBackgroundCollectionRequest(url, page, action)).toBe(false);
    });
    it('never hides the selected form action even when its path resembles analytics', () => {
        expect(isBackgroundCollectionRequest('https://directory.example/g/collect?v=2', page, 'https://directory.example/g/collect')).toBe(false);
    });
});
