import mongoose,{Schema,type InferSchemaType,type Model} from 'mongoose';
const scope={organizationId:{type:Schema.Types.ObjectId,required:true},companyId:{type:Schema.Types.ObjectId,required:true},userId:{type:String,required:true}};
const projectSchema=new Schema({...scope,title:{type:String,required:true},revision:{type:Number,default:0},sourceId:Schema.Types.ObjectId,
    review:{type:String,enum:['draft','ready','approved','changes_requested'],default:'draft'},reviewNote:{type:String,default:''},reviewedBy:String,reviewedAt:Date,
},{timestamps:true});
projectSchema.index({organizationId:1,companyId:1,updatedAt:-1});
const fileSchema=new Schema({...scope,projectId:{type:Schema.Types.ObjectId,required:true},size:{type:Number,required:true},sha256:{type:String,required:true},revision:{type:Number,required:true},state:{type:String,enum:['pending','verifying','complete','deleting','deleted'],default:'pending'},lease:String,expiresAt:Date},{timestamps:true});
fileSchema.index({organizationId:1,companyId:1,projectId:1});
type Project=InferSchemaType<typeof projectSchema>;type File=InferSchemaType<typeof fileSchema>;
export const ThreeDProject:Model<Project>=(mongoose.models.ThreeDProject as Model<Project>)??mongoose.model<Project>('ThreeDProject',projectSchema);
export const ThreeDFile:Model<File>=(mongoose.models.ThreeDFile as Model<File>)??mongoose.model<File>('ThreeDFile',fileSchema);
