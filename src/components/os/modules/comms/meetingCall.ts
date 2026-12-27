import type {Room} from 'livekit-client';

export type Feed={key:string;name:string;stream:MediaStream;camera:boolean;screen?:boolean;local?:boolean;connected:boolean};
export type Call={stop:()=>void;mute:(muted:boolean)=>Promise<void>;camera:(enabled:boolean)=>Promise<void>;screen?:(enabled:boolean)=>Promise<void>};
type Events={feeds:(rows:Feed[])=>void;lost:(reason:string)=>void;warning:(message:string)=>void};
export async function connectCall(id:string,video:boolean,events:Events,signal:AbortSignal):Promise<Call>{
    const response=await fetch('/api/os/comms/team/'+id+'/voice',{method:'POST',signal});
    const data=await response.json();
    if(response.status===503)return directCall(id,video,events,signal);
    if(!response.ok)throw Error(data.error||'Could not join.');
    const [{RoomEvent,Track},{mediaRoom,publishScreen,stopScreen}]=await Promise.all([import('livekit-client'),import('@/lib/comms/mediaRoom')]);
    signal.throwIfAborted();
    const room:Room=mediaRoom(true);
    const refresh=()=>{
        const rows:Feed[]=[];
        for(const p of [room.localParticipant,...room.remoteParticipants.values()]){
            const local=p===room.localParticipant,name=p.name||p.identity;
            const tracks=[...p.trackPublications.values()].flatMap(t=>t.track&&!t.isMuted&&[Track.Source.Camera,Track.Source.Microphone].includes(t.source)?[t.track.mediaStreamTrack]:[]);
            rows.push({key:p.identity,name,stream:new MediaStream(tracks),local,camera:p.isCameraEnabled,connected:true});
            const screen=p.getTrackPublication(Track.Source.ScreenShare)?.track;
            if(screen)rows.push({key:p.identity+'/screen',name:name+' · Screen',stream:new MediaStream([screen.mediaStreamTrack]),local,camera:true,screen:true,connected:true});
        }
        events.feeds(rows);
    };
    const stop=()=>{room.removeAllListeners();void room.disconnect()};
    signal.addEventListener('abort',stop,{once:true});
    room.on(RoomEvent.TrackSubscribed,refresh).on(RoomEvent.TrackUnsubscribed,refresh)
        .on(RoomEvent.LocalTrackPublished,refresh).on(RoomEvent.LocalTrackUnpublished,refresh)
        .on(RoomEvent.TrackMuted,refresh).on(RoomEvent.TrackUnmuted,refresh)
        .on(RoomEvent.ParticipantConnected,refresh).on(RoomEvent.ParticipantDisconnected,refresh)
        .on(RoomEvent.Disconnected,()=>events.lost('Call disconnected.'));
    try{
        await room.connect(data.url,data.token);signal.throwIfAborted();
        await room.localParticipant.setMicrophoneEnabled(true);signal.throwIfAborted();
        if(video)await room.localParticipant.setCameraEnabled(true);
        signal.throwIfAborted();refresh();
        return {stop,screen:async enabled=>{if(enabled)await publishScreen(room,true,async()=>signal.throwIfAborted());else await stopScreen(room);refresh()},mute:async m=>{await room.localParticipant.setMicrophoneEnabled(!m);refresh()},camera:async enabled=>{await room.localParticipant.setCameraEnabled(enabled);refresh()}};
    }catch(e){stop();throw e}
}

type Participant={key:string;name:string;camera:boolean;description?:RTCSessionDescriptionInit};
type Link={pc:RTCPeerConnection;stream:MediaStream;video?:RTCRtpSender;name:string;camera:boolean};
async function directCall(id:string,video:boolean,events:Events,signal:AbortSignal):Promise<Call>{
    const key=crypto.randomUUID(),url='/api/os/comms/team/'+id+'/call';
    const local=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true},video:video?{width:{ideal:640},height:{ideal:360}}:false});
    const links=new Map<string,Link>();
    let timer:ReturnType<typeof setTimeout>|undefined,stopped=false;
    const send=async(action:string,extra:object={})=>{
        const r=await fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({key,action,camera:!!local.getVideoTracks().length,...extra}),keepalive:action==='leave',signal:action==='leave'?undefined:AbortSignal.any([signal,AbortSignal.timeout(10000)])});
        if(!r.ok)throw Error('Could not maintain this call. Rejoin to reconnect.');
        return r.json() as Promise<{peers:Participant[];iceServers:RTCIceServer[]}>;
    };
    const refresh=()=>{if(!stopped)events.feeds([{key,name:'You',stream:local,local:true,camera:!!local.getVideoTracks().length,connected:true},...[...links].map(([id,p])=>({key:id,name:p.name,stream:p.stream,camera:p.camera,connected:p.pc.connectionState==='connected'}))])};
    const stop=()=>{
        if(stopped)return;stopped=true;clearTimeout(timer);
        local.getTracks().forEach(t=>t.stop());links.forEach(l=>l.pc.close());links.clear();
        void send('leave').catch(()=>{});
    };
    signal.addEventListener('abort',stop,{once:true});
    try{
        signal.throwIfAborted();
        const first=await send('join');
        const negotiate=async(p:Participant)=>{
            let link=links.get(p.key);
            if(!link){
                const pc=new RTCPeerConnection({iceServers:first.iceServers});
                pc.addTrack(local.getAudioTracks()[0],local);
                // Only the offerer creates the video m-line. The answering peer must
                // reuse it, or enabling its camera later writes to an unnegotiated sender.
                const sender=key<p.key?pc.addTransceiver(local.getVideoTracks()[0]??'video',{direction:'sendrecv',streams:[local]}).sender:undefined;
                const stream=new MediaStream();
                pc.ontrack=e=>{stream.addTrack(e.track);refresh()};
                pc.onconnectionstatechange=()=>{refresh();if(pc.connectionState==='failed')events.warning('A participant could not connect. Rejoin or configure a TURN relay.')};
                link={pc,stream,name:p.name,camera:p.camera,video:sender};
                links.set(p.key,link);
            }
            const {pc}=link;link.camera=p.camera;
            const offer=key<p.key;
            if(pc.remoteDescription)return;
            if(p.description&&p.description.type===(offer?'answer':'offer'))await pc.setRemoteDescription(p.description);
            if(pc.localDescription||(!offer&&!pc.remoteDescription))return;
            if(!offer){
                const video=pc.getTransceivers().find(t=>t.receiver.track.kind==='video');
                if(video){
                    video.direction='sendrecv';
                    link.video=video.sender;
                    await video.sender.replaceTrack(local.getVideoTracks()[0]??null);
                }
            }
            await pc.setLocalDescription(offer?await pc.createOffer():await pc.createAnswer());
            if(pc.iceGatheringState!=='complete')await new Promise<void>(resolve=>{
                const done=()=>{clearTimeout(timeout);pc.onicegatheringstatechange=null;resolve()};
                const timeout=setTimeout(done,4500);
                pc.onicegatheringstatechange=()=>{if(pc.iceGatheringState==='complete')done()};
            });
            if(!stopped)await send('signal',{to:p.key,description:pc.localDescription});
        };
        const poll=async(initial?:Participant[])=>{
            try{
                const peers=initial??(await send('poll')).peers;
                if(stopped)return;
                for(const [id,l] of links)if(!peers.some(p=>p.key===id)){l.pc.close();links.delete(id)}
                await Promise.all(peers.map(negotiate));refresh();
                if(!stopped)timer=setTimeout(()=>void poll(),2000);
            }catch{if(!stopped)events.lost('Call interrupted. Rejoin to reconnect.')}
        };
        signal.throwIfAborted();void poll(first.peers);
        return {stop,mute:async m=>{local.getAudioTracks().forEach(t=>{t.enabled=!m})},camera:async enabled=>{
            const old=local.getVideoTracks()[0];
            const track=enabled?(await navigator.mediaDevices.getUserMedia({video:{width:{ideal:640},height:{ideal:360}}})).getVideoTracks()[0]:null;
            if(stopped){track?.stop();return}
            if(old){local.removeTrack(old);old.stop()}
            if(track)local.addTrack(track);
            try{await Promise.all([...links.values()].map(l=>l.video?.replaceTrack(track)))}
            catch(e){if(track){track.stop();local.removeTrack(track)}throw e}
            finally{refresh()}
        }};
    }catch(e){stop();throw e}
}
