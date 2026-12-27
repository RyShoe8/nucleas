'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { startSpeechCapture, type SpeechCapture } from '@/lib/voice/serverSpeech';
import { getVoiceConfig } from '@/lib/voice/voiceConfig';
import { connectCall, type Feed, type Call } from './meetingCall';

function deviceProblem(error:unknown, devices:string){
    if(error instanceof Error && (error.name==='NotAllowedError'||error.name==='PermissionDeniedError')){
        const help=window.nucleasDesktop
            ? 'If no prompt appears, check Windows Settings → Privacy & security and allow desktop apps to access the device.'
            : 'If no prompt appears, check the site permissions in your browser.';
        return 'Allow '+devices+' access when prompted, then try again. '+help;
    }
    return error instanceof Error?error.message:'Could not start the call.';
}

export function useRoomVoice(id:string, ended:boolean, onSpoken:(text:string)=>void) {
    const [state,setState]=useState<'off'|'joining'|'on'>('off');
    const [feeds,setFeeds]=useState<Feed[]>([]);
    const [muted,setMuted]=useState(false),[notice,setNotice]=useState(''),[speaking,setSpeaking]=useState(false);
    const active=useRef<AbortController|null>(null),call=useRef<Call|null>(null),spoken=useRef(onSpoken);
    const queue=useRef<string[]>([]), talking=useRef(false);
    useEffect(()=>{spoken.current=onSpoken},[onSpoken]);
    const leave=useCallback(()=>{
        active.current?.abort(); active.current=null;call.current=null;
        queue.current=[];
        if(talking.current)window.speechSynthesis?.cancel();
        talking.current=false;
        setState('off');setFeeds([]);setMuted(false);setSpeaking(false);setNotice('');
    },[]);
    useEffect(()=>{if(ended)queueMicrotask(leave);return leave},[ended,id,leave]);
    const join=async(video:boolean)=>{
        if(active.current||ended)return;
        const ctl=new AbortController();active.current=ctl;setState('joining');setNotice('');
        const lost=(message:string)=>{if(!ctl.signal.aborted){leave();setNotice(message)}};
        try{
            const connection=await connectCall(id,video,{feeds:rows=>{if(!ctl.signal.aborted)setFeeds(rows)},lost,warning:setNotice},ctl.signal);
            if(ctl.signal.aborted){connection.stop();return}
            call.current=connection;setCanShare(!!connection.screen&&!!navigator.mediaDevices?.getDisplayMedia);setState('on');
        }catch(e){lost(deviceProblem(e,video?'camera and microphone':'microphone'))}
    };
    const local=feeds.find(f=>f.local&&!f.screen),track=local?.stream.getAudioTracks()[0];
    const mute=async()=>{
        if(!call.current)return;
        if(!muted)setMuted(true);
        try{await call.current.mute(!muted);setMuted(!muted)}
        catch{leave();setNotice('Could not change microphone. Call disconnected.')}
    };
    const camera=async()=>{
        try{await call.current?.camera(!local?.camera);setNotice('')}
        catch(e){if(local?.camera)leave();setNotice(deviceProblem(e,'camera'))}
    };
    useEffect(()=>{
        if(!track||ended||muted||state!=='on'||speaking)return;
        let stopped=false;
        const captures=new Set<SpeechCapture>();
        let transcripts=Promise.resolve();
        const listen=()=>{
            if(stopped||talking.current)return;
            // Keep recording the next turn while speech recognition processes the previous one.
            let restarted=false;
            const restart=()=>{if(!restarted){restarted=true;listen()}};
            const capture=startSpeechCapture({track,endpoint:getVoiceConfig().serverSttEndpoint,silenceMs:1050,maxMs:30000,noSpeechMs:15000,onTranscribing:restart});
            captures.add(capture);
            const result=capture.done.then(text=>{
                if(!stopped)restart();
                return {text};
            },error=>({error})).finally(()=>captures.delete(capture));
            transcripts=transcripts.then(async()=>{
                const outcome=await result;
                if(stopped)return;
                if('error' in outcome){
                    leave();setNotice(outcome.error instanceof Error?outcome.error.message:'Could not transcribe speech. Rejoin to try again.');
                }else if(outcome.text.trim())spoken.current(outcome.text.trim());
            });
        };
        listen();
        return ()=>{stopped=true;for(const capture of captures)capture.cancel()};
    },[track,state,ended,muted,speaking,leave]);
    const say=useCallback((text:string)=>{
        const ctl=active.current;
        if(!call.current||!ctl||!window.speechSynthesis)return;
        queue.current.push(text);
        if(talking.current)return;
        function next(){
            if(ctl!==active.current)return;
            const line=queue.current.shift();
            talking.current=!!line;setSpeaking(!!line);
            if(!line)return;
            const utterance=new SpeechSynthesisUtterance(line);
            utterance.onend=utterance.onerror=next;
            window.speechSynthesis.speak(utterance);
        }
        next();
    },[]);
    const sharing=feeds.some(f=>f.local&&f.screen);
    const [canShare,setCanShare]=useState(false),[shareBusy,setShareBusy]=useState(false);
    const screen=async()=>{
        if(!call.current?.screen||shareBusy)return;
        setShareBusy(true);
        try{await call.current.screen(!sharing);setNotice('')}
        catch(e){setNotice(deviceProblem(e,'screen'))}
        finally{setShareBusy(false)}
    };
    return {state,feeds,muted,notice,speaking,say,join,leave,mute,camera,video:!!local?.camera,canShare,screen,sharing,shareBusy};
}
