import mongoose,{Schema,type InferSchemaType,type Model} from 'mongoose';
// Tripo Studio accounts are personal: an org membership never grants another user's token.
const accountSchema=new Schema({
    organizationId:{type:Schema.Types.ObjectId,required:true},userId:{type:String,required:true},
    provider:{type:String,enum:['tripo'],default:'tripo'},sealed:{type:String,required:true,select:false},
    connectedAt:{type:Date,required:true},expiresAt:Date,refreshLease:String,refreshUntil:Date,
    toolNames:[String],toolsCheckedAt:Date,
},{timestamps:true});
accountSchema.index({organizationId:1,userId:1,provider:1},{unique:true});
const stateSchema=new Schema({
    digest:{type:String,required:true,unique:true},organizationId:{type:Schema.Types.ObjectId,required:true},
    userId:{type:String,required:true},sealed:{type:String,required:true,select:false},expiresAt:{type:Date,required:true},
});
stateSchema.index({expiresAt:1},{expireAfterSeconds:0});
type Account=InferSchemaType<typeof accountSchema>;
type State=InferSchemaType<typeof stateSchema>;
export const ThreeDAccount:Model<Account>=(mongoose.models.ThreeDAccount as Model<Account>)??mongoose.model<Account>('ThreeDAccount',accountSchema);
export const ThreeDOAuthState:Model<State>=(mongoose.models.ThreeDOAuthState as Model<State>)??mongoose.model<State>('ThreeDOAuthState',stateSchema);
