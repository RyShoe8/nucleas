import {z} from 'zod';

export const AUDIO_VOICES=[
  {id:'af_heart',name:'Heart · American woman'}, {id:'af_bella',name:'Bella · American woman'},
  {id:'am_michael',name:'Michael · American man'}, {id:'am_fenrir',name:'Fenrir · American man'},
  {id:'bf_emma',name:'Emma · British woman'}, {id:'bf_isabella',name:'Isabella · British woman'},
  {id:'bm_george',name:'George · British man'}, {id:'bm_fable',name:'Fable · British man'},
] as const;
export const audioRequestSchema=z.object({
  kind:z.enum(['narration','music','sound_effect']),
  brief:z.string().trim().min(3).max(2400),
  script:z.string().trim().max(3500).default(''),
  voice:z.enum(['af_heart','af_bella','am_michael','am_fenrir','bf_emma','bf_isabella','bm_george','bm_fable']).default('af_heart'),
  speed:z.number().min(.8).max(1.2).default(1),
  duration:z.number().min(.5).max(120).default(20),
  variants:z.number().int().min(1).max(2).default(1),
  seed:z.number().int().min(0).max(2147483646).default(42),
  pronunciation:z.array(z.object({word:z.string().trim().min(1).max(80),say:z.string().trim().min(1).max(120)}).strict()).max(12).default([]),
}).strict().superRefine((r,c)=>{
  if(r.kind==='narration'&&!r.script)c.addIssue({code:'custom',message:'Write or draft the narration script first.'});
  if(r.kind==='sound_effect'&&r.duration>30)c.addIssue({code:'custom',message:'Sound effects can be up to 30 seconds.'});
  if(r.kind==='music'&&r.duration<10)c.addIssue({code:'custom',message:'Music needs at least 10 seconds.'});
  if(r.kind==='narration'&&r.variants!==1)c.addIssue({code:'custom',message:'Narration produces one take; change the voice to generate another.'});
});
export type AudioRequest=z.infer<typeof audioRequestSchema>;
export const audioMetricsSchema=z.object({duration:z.number().positive().max(240),sampleRate:z.number().int().min(16000).max(96000),channels:z.number().int().min(1).max(2),peak:z.number().min(0).max(1),rms:z.number().min(0).max(1),lufs:z.number().min(-100).max(0).nullable(),clippedFraction:z.number().min(0).max(1),silenceFraction:z.number().min(0).max(1),warnings:z.array(z.string().max(300)).max(12),transcript:z.string().max(5000).optional(),wordAgreement:z.number().min(0).max(1).optional()}).strict();
export type AudioMetrics=z.infer<typeof audioMetricsSchema>;
export const audioEditSchema=z.object({start:z.number().min(0).max(240),end:z.number().positive().max(240),gainDb:z.number().min(-24).max(12),fadeIn:z.number().min(0).max(10),fadeOut:z.number().min(0).max(10)}).strict().refine(e=>e.end>e.start&&e.fadeIn+e.fadeOut<=e.end-e.start,'Trim and fades must fit the clip.');
export type AudioEdit=z.infer<typeof audioEditSchema>;
export const AUDIO_MODELS={
  narration:{name:'Kokoro 82M',license:'Apache-2.0',source:'https://huggingface.co/hexgrad/Kokoro-82M'},
  music:{name:'ACE-Step 1.5',license:'MIT',source:'https://github.com/ACE-Music/ACE-Step-1.5'},
  sound_effect:{name:'MOSS SoundEffect 2.0',license:'Apache-2.0',source:'https://huggingface.co/OpenMOSS-Team/MOSS-SoundEffect-v2.0'},
} as const;
