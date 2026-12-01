import mongoose,{Schema,type InferSchemaType,type Model} from 'mongoose';
const schema=new Schema({
  organizationId:{type:Schema.Types.ObjectId,required:true},companyId:{type:Schema.Types.ObjectId,required:true},projectId:{type:Schema.Types.ObjectId,required:true},userId:{type:Schema.Types.ObjectId,required:true},
  request:{type:Schema.Types.Mixed,required:true},plan:Schema.Types.Mixed,draft:Schema.Types.Mixed,direction:Schema.Types.Mixed,modelTrace:{type:[Schema.Types.Mixed],default:[]},
  status:{type:String,enum:['queued','running','ready','accepted','rejected','failed','cancelled'],default:'queued'},progress:String,error:String,
  tokenHash:String,leaseUntil:Date,attempts:{type:Number,default:0},
  variants:{type:[new Schema({index:Number,fileId:Schema.Types.ObjectId,seed:Number,metrics:Schema.Types.Mixed,engine:Schema.Types.Mixed},{_id:false})],default:[]},
  acceptedFileId:Schema.Types.ObjectId,acceptedBy:Schema.Types.ObjectId,acceptedAt:Date,edit:Schema.Types.Mixed,
},{timestamps:true});
schema.index({status:1,createdAt:1});schema.index({organizationId:1,companyId:1,projectId:1,createdAt:-1});
type Doc=InferSchemaType<typeof schema>;
export const AudioGeneration:Model<Doc>=(mongoose.models.AudioGeneration as Model<Doc>|undefined)??mongoose.model('AudioGeneration',schema);
