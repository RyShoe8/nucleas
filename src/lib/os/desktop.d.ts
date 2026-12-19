export {};
declare global {
    interface Window {
        nucleasDesktop?: {
            localSpeech?: { ():Promise<{ready:boolean;model:string}>; (pcm:Uint8Array):Promise<string> };
            gam?: (request:Record<string,unknown>)=>Promise<unknown>;
            operator?: (request:import('../operator/desktop').DesktopRequest)=>Promise<import('../operator/desktop').DesktopFrame>;
            attentionChanged?: (change: { jobId: string; dismissed: boolean } | { itemId: string }) => Promise<void>;
            showLauncher?: () => Promise<void>;
            captureState?: (active: boolean) => Promise<void>;
            listWindows?: () => Promise<import('./windowCommand').CommandWindow[]>;
            controlWindow?: (id:string,action:'close'|'minimize'|'restore') => Promise<{ok:boolean;message?:string}>;
            openDirectory?: (url: string) => Promise<void>;
            openModule: (moduleId: string, payload?: Record<string, string>) => Promise<void>;
            /** The main Nucleas window asked this window to start listening. Returns a function that stops listening for it. */
            speechActivity?: (active: boolean) => Promise<void>;
            voiceActivity?: (active: boolean, phase?: string) => Promise<void>;
            /** Reports a spoken-command result from the hidden voice page so the desktop bar can show it. */
            voiceMessage?: (text: string) => Promise<void>;
            pendingVoice?: () => Promise<boolean>;
            onVoiceStart?: (callback: () => void) => () => void;
            /** Only the main Ask window may read/accept taskbar questions, after sign-in and history load. */
            pendingTaskbarAsk?: () => Promise<{ id: string; text: string } | null>;
            acceptTaskbarAsk?: (id: string) => Promise<boolean>;
            onTaskbarAsk?: (callback: () => void) => () => void;
            /** The Office (main window) only: start voice in Ask, read and follow the app's version and update state. */
            startVoice?: () => Promise<void>;
            desktopState?: () => Promise<{ version: string; update: { phase: string; text: string }; taskbar?:{enabled:boolean;supported:boolean;mode:string;detail:string} }>;
            onDesktopState?: (callback: (state: { version: string; update: { phase: string; text: string }; taskbar?:{enabled:boolean;supported:boolean;mode:string;detail:string} }) => void) => () => void;
            enableTaskbar?:()=>Promise<void>;
            checkUpdate?: () => Promise<void>;
            installUpdate?: () => Promise<void>;
        };
    }
}
