import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import { transcribeSpeech } from '@/lib/ai/transcribeAudio';
afterEach(() => vi.unstubAllGlobals());
import mongoose,{Types} from 'mongoose';
import {MongoMemoryReplSet} from 'mongodb-memory-server-core';
import {AiBudget,AiBudgetReservation,AiRun} from '@/lib/models/AiControl';
import {trackVoiceTranscription,voiceCharge,voiceUsage} from './usage';
vi.mock('@/lib/ai/control/config',()=>({getPipelineInferencePolicy:async()=>({digest:'test',organizationLimitMicros:10000,projectLimitMicros:10000})}));
vi.mock('@/lib/ai/control/itemCap',()=>({readItemCapMicros:async()=>10000}));
let replica:MongoMemoryReplSet;
const org=String(new Types.ObjectId()),user=String(new Types.ObjectId());
beforeAll(async()=>{replica=await MongoMemoryReplSet.create({replSet:{count:1,storageEngine:'wiredTiger',ip:'127.0.0.1'}});await mongoose.connect(replica.getUri('voice_cost_test'));await Promise.all([AiRun.init(),AiBudget.init(),AiBudgetReservation.init()]);},120000);
afterAll(async()=>{await mongoose.disconnect();await replica?.stop();});
beforeEach(async()=>{await Promise.all([AiRun.deleteMany({}),AiBudget.deleteMany({}),AiBudgetReservation.deleteMany({})]);});
describe('voice accounting',()=>{
 it('saves real voice receipts and the server credential label on success and rejection',async()=>{
  vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(Response.json({text:'private',duration:3},{headers:{'x-request-id':'req_voice'}})).mockResolvedValueOnce(new Response('denied',{status:401})));
  await trackVoiceTranscription(org,user,()=>transcribeSpeech(Buffer.from('audio'),'audio/webm','secret'));
  await expect(trackVoiceTranscription(org,user,()=>transcribeSpeech(Buffer.from('audio'),'audio/webm','secret'))).rejects.toThrow('401');
  const completed=await AiRun.findOne({organizationId:org,status:'completed'}).lean();
  expect(completed).toMatchObject({credentialLabel:'OpenAI · server transcription credential',audioSeconds:3,modelCalls:[{endpointHost:'api.openai.com',requestId:'req_voice',state:'validated'}]});
  const failed=await AiRun.findOne({organizationId:org,status:'failed'}).lean();
  expect(failed?.modelCalls?.[0]).toMatchObject({httpStatus:401,state:'http_error'});
  expect(JSON.stringify([completed,failed])).not.toMatch(/private|secret/);
 });
 it('charges duration, not tokens, and preserves unknown duration',()=>{expect(voiceCharge(10.4)).toEqual({billedSeconds:10,costMicros:1000});expect(voiceCharge(null)).toBeNull();expect(voiceCharge(NaN)).toBeNull();});
 it('settles once in the shared ledger without storing the audio or transcript',async()=>{
  expect(await trackVoiceTranscription(org,user,async()=>({text:'private transcript',durationSeconds:10}))).toBe('private transcript');
  const budget=await AiBudget.findOne({organizationId:org,scopeKey:'organization'}).lean();
  expect(budget).toMatchObject({spentMicros:1000,reservedMicros:0});
  const run=await AiRun.findOne({organizationId:org}).lean();expect(run).toMatchObject({provider:'openai',model:'whisper-1',audioSeconds:10,costMicros:1000,status:'completed'});
  expect(JSON.stringify(run)).not.toContain('private transcript');
  expect(await voiceUsage(org,new Date().toISOString().slice(0,7))).toMatchObject({attempts:1,completed:1,costMicros:1000,unknownCosts:0});
  expect((await voiceUsage('another-org',new Date().toISOString().slice(0,7))).attempts).toBe(0);
 });
 it('does not send audio when budget admission fails',async()=>{
  const period=new Date().toISOString().slice(0,7);
  await AiBudget.create({organizationId:org,scopeKey:'organization',period,limitMicros:10000,spentMicros:9000,reservedMicros:0});
  const work=vi.fn(async()=>({text:'test',durationSeconds:10}));
  await expect(trackVoiceTranscription(org,user,work)).rejects.toThrow('cannot reserve');expect(work).not.toHaveBeenCalled();expect(await AiRun.countDocuments()).toBe(0);
 });
 it('keeps unknown costs unconfirmed instead of recording zero',async()=>{
  await trackVoiceTranscription(org,user,async()=>({text:'test',durationSeconds:null}));
  await expect(trackVoiceTranscription(org,user,async()=>{throw Error('timeout');})).rejects.toThrow('timeout');
  const summary=await voiceUsage(org,new Date().toISOString().slice(0,7));expect(summary).toMatchObject({attempts:2,completed:1,unknownCosts:2});
  expect(await AiBudget.findOne({organizationId:org,scopeKey:'organization'}).lean()).toMatchObject({spentMicros:0,reservedMicros:6000});
 });
});
