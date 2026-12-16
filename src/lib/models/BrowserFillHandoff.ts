import mongoose, {Schema,type InferSchemaType,type Model} from 'mongoose';
const schema=new Schema({
  tokenHash:{type:String,required:true,unique:true},
  organizationId:{type:Schema.Types.ObjectId,required:true},
  userId:{type:String,required:true},
  opportunityId:{type:Schema.Types.ObjectId,required:true},
  allowRemote:Boolean,
  executionUrl:String,
  executionEmail:String,
  executionHash:{type:String,index:true},
  opportunityVersion:Date,
  packet:{type:Schema.Types.Mixed,required:true},
  expiresAt:{type:Date,required:true},
});
schema.index({expiresAt:1},{expireAfterSeconds:0});
type Handoff=InferSchemaType<typeof schema>;
export const BrowserFillHandoff:Model<Handoff>=(mongoose.models.BrowserFillHandoff as Model<Handoff>|undefined)??mongoose.model<Handoff>('BrowserFillHandoff',schema);
