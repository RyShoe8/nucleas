import mongoose,{Schema,type InferSchemaType,type Model} from 'mongoose';
const projectSchema=new Schema({
  organizationId:{type:Schema.Types.ObjectId,required:true},companyId:{type:Schema.Types.ObjectId,required:true},userId:{type:Schema.Types.ObjectId,required:true},
  title:{type:String,required:true},editor:{type:String,enum:['filmcraft','effectcraft'],required:true},brief:{type:String,default:''},
  studio:{type:String,enum:['video','audio'],default:'video'},
  revision:{type:Number,default:0},sourceId:Schema.Types.ObjectId,
  // Metadata only; source bytes stay in Rogly. Old revisions remain immutable VideoFiles.
  mediaIds:{type:[Schema.Types.ObjectId],default:[]},
  inspection:{type:String,default:''},
  proposal:{type:Schema.Types.Mixed},
  modelTrace:{type:[Schema.Types.Mixed],default:[]},
  cleanupAt:Date,
  storageLease:String,storageLeaseUntil:Date,
  latestRenderId:Schema.Types.ObjectId,
  productionOptions:Schema.Types.Mixed,
  launchPromo: {type:new Schema({jobId:Schema.Types.ObjectId, gameUrl:String, gameTitle:String,
    state:{type:String,enum:['pending','preparing','queued','needs_footage','failed']}, nextAttemptAt:Date, attempts:{type:Number,default:0}, note:String, sources:[String]
  },{_id:false})},
},{timestamps:true});
projectSchema.index({'launchPromo.state':1,'launchPromo.nextAttemptAt':1},{partialFilterExpression:{'launchPromo.state':{$exists:true}}});
projectSchema.index({organizationId:1,companyId:1,updatedAt:-1});
const fileSchema=new Schema({
  organizationId:{type:Schema.Types.ObjectId,required:true},companyId:{type:Schema.Types.ObjectId,required:true},projectId:{type:Schema.Types.ObjectId,required:true},userId:{type:Schema.Types.ObjectId,required:true},
  name:{type:String,required:true},extension:{type:String,required:true},kind:{type:String,enum:['source','media','render'],required:true},
  size:{type:Number,required:true},sha256:{type:String,required:true},state:{type:String,enum:['pending','verifying','complete','deleting','deleted'],default:'pending'},
  lease:String,expiresAt:Date,revision:Number,sourceId:Schema.Types.ObjectId,mediaIds:{type:[Schema.Types.ObjectId],default:[]},
  approvedBy:Schema.Types.ObjectId,approvedAt:Date,checks:Schema.Types.Mixed,
  deletedAt:Date,deleteReason:String,
  analysis:Schema.Types.Mixed,
  importedFrom:Schema.Types.ObjectId,
  generatedAudio:Schema.Types.Mixed,
  publicToken:String,
  captureSources:{type:[String],default:undefined},
},{timestamps:true});
fileSchema.index({organizationId:1,companyId:1,projectId:1,createdAt:-1});
// Keep expired metadata until cleanup has removed both staging and any promoted orphan.
fileSchema.index({expiresAt:1});
fileSchema.index({publicToken:1},{unique:true,sparse:true});
type ProjectDoc=InferSchemaType<typeof projectSchema>;type FileDoc=InferSchemaType<typeof fileSchema>;
export const VideoProject:Model<ProjectDoc>=(mongoose.models.VideoProject as Model<ProjectDoc>|undefined)??mongoose.model('VideoProject',projectSchema);
export const VideoFile:Model<FileDoc>=(mongoose.models.VideoFile as Model<FileDoc>|undefined)??mongoose.model('VideoFile',fileSchema);
const renderSchema=new Schema({
  organizationId:{type:Schema.Types.ObjectId,required:true},companyId:{type:Schema.Types.ObjectId,required:true},projectId:{type:Schema.Types.ObjectId,required:true},userId:{type:Schema.Types.ObjectId,required:true},
  sourceId:Schema.Types.ObjectId,mediaIds:{type:[Schema.Types.ObjectId],default:[]},revision:{type:Number,required:true},editor:{type:String,enum:['filmcraft','effectcraft'],required:true},
  mode:{type:String,enum:['render','produce'],default:'render'},options:Schema.Types.Mixed,direction:Schema.Types.Mixed,draft:Schema.Types.Mixed,story:Schema.Types.Mixed,evidence:{type:[Schema.Types.Mixed],default:[]},sourceUploadId:Schema.Types.ObjectId,editSaved:{type:Boolean,default:false},quality:Schema.Types.Mixed,modelTrace:{type:[Schema.Types.Mixed],default:[]},
  status:{type:String,enum:['queued','running','completed','failed','cancelled'],default:'queued'},progress:String,error:String,tokenHash:String,leaseUntil:Date,attempts:{type:Number,default:0},outputFileId:Schema.Types.ObjectId,technical:Schema.Types.Mixed,
  captureFileId:Schema.Types.ObjectId,captureSaved:{type:Boolean,default:false},
},{timestamps:true});
renderSchema.index({status:1,createdAt:1});renderSchema.index({organizationId:1,companyId:1,projectId:1,createdAt:-1});
type RenderDoc=InferSchemaType<typeof renderSchema>;
export const VideoRender:Model<RenderDoc>=(mongoose.models.VideoRender as Model<RenderDoc>|undefined)??mongoose.model('VideoRender',renderSchema);
