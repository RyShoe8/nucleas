import mongoose, { Schema, Document, Model, Types } from 'mongoose';
import {
  type SocialNetwork,
  type IProjectSocialLink,
  type TechStackCategory,
  type IProjectTechStackItem,
  type MarketingStackCategory,
  type IProjectMarketingStackItem,
  type IPlatformStackItem,
  type ProjectActionButtonKind,
  type IProjectActionButton,
  socialLinksSchemaDefinition,
  techStackSchemaDefinition,
  marketingStackSchemaDefinition,
  platformStacksSchemaDefinition,
  actionButtonsSchemaDefinition,
} from '@/lib/models/platformFields';

export type {
  SocialNetwork,
  IProjectSocialLink,
  TechStackCategory,
  IProjectTechStackItem,
  MarketingStackCategory,
  IProjectMarketingStackItem,
  IPlatformStackItem,
  ProjectActionButtonKind,
  IProjectActionButton,
};

export type ProjectStatus = 'planning' | 'in-development' | 'launched' | 'in-review' | 'completed';
export type ProjectType = 'internal' | 'client' | 'client-admin';
export type ProjectCategory = 'website' | 'store' | 'app' | 'generic';
export type TaskStatus = 'active' | 'completed' | 'in-review';

export interface IProjectTask {
  objectiveId?: Types.ObjectId;
  aiPlanId?: Types.ObjectId;
  acceptanceCriteria?: string[];
  dependencyTaskIds?: Types.ObjectId[];
  _id?: Types.ObjectId; // Mongoose adds by default; use for stable task references (project.tasks.id(taskId))
  name: string;
  description?: string;
  startDate?: Date;
  endDate?: Date;
  estimatedHours?: number;
  assignedTo?: string; // Legacy - kept for backward compatibility
  assignedToEmployeeId?: Types.ObjectId; // Legacy single assignment (synced from first in array)
  assignedToEmployeeIds?: Types.ObjectId[];
  status?: TaskStatus;
  /** Set when status transitions to completed; cleared when reopened. */
  completedAt?: Date;
  /** Shared id when created as part of a recurring series (instance generation). */
  recurrenceSeriesId?: string;
  /** Repeat interval for this series (daily, weekly, biweekly, monthly). */
  recurrencePreset?: 'daily' | 'weekly' | 'biweekly' | 'monthly';
  /** Employee who created this task (for creator delete permission). */
  createdByEmployeeId?: Types.ObjectId;
}

export interface IProject extends Document {
  name: string;
  description?: string;
  url?: string; // Legacy field, kept for backward compatibility
  urls?: string[]; // New field for multiple URLs
  /** Dev / non-production deploy URL (workspace projects panel; e.g. preview or staging from git). */
  devUrl?: string;
  /** Production / live site URL (workspace projects panel). */
  liveUrl?: string;
  /** Social profile links shown after Live URL in project overview. */
  socialLinks?: IProjectSocialLink[];
  /** When false, Socials toolbar button is hidden; add via smart button instead. */
  socialsToolbarVisible?: boolean;
  /** Technologies used on this project (hosting, database, API, framework, payments). */
  techStack?: IProjectTechStackItem[];
  /** Marketing & analytics tools (email, analytics, social management, CRM). */
  marketingStack?: IProjectMarketingStackItem[];
  /** Custom catalog-backed platform stacks (user-created stack types). */
  platformStacks?: Record<string, IPlatformStackItem[]>;
  projectType: ProjectType;
  clientId?: Types.ObjectId | string;
  category: ProjectCategory;
  color: string;
  /** Ordered palette: [0] = primary (kept in sync with `color` on save). Hex or rgb()/rgba() strings. */
  colorPalette?: string[];
  /** Ordered brand typefaces: [0] = primary font family name (or CSS font-family stack). */
  fontPalette?: string[];
  logo?: string; // Project logo URL
  status: ProjectStatus;
  /** Set when status transitions to completed; cleared when reopened. */
  completedAt?: Date;
  endDate?: Date; // Optional end date - project stops appearing on status page after this date
  estimatedHours?: number;
  assignedTo?: string; // Legacy - kept for backward compatibility
  assignedToEmployeeId?: Types.ObjectId; // Legacy single assignment - kept for backward compatibility
  assignedToEmployeeIds?: Types.ObjectId[]; // New field for multiple assignments using employee IDs
  assignedToNames?: string[]; // New field for multiple assignments using names (for backward compatibility)
  tasks?: IProjectTask[];
  /** Smart buttons: Available vs Active; no duplicates in Active, removed from Available. */
  actionButtons?: IProjectActionButton[];
  /** Client portal: slug for URL (e.g. /portal/abc123). */
  clientPortalSlug?: string;
  /** Client portal: optional token for authenticated access. */
  clientPortalToken?: string;
  /** Emails to which a client invite was sent (display only). */
  invitedClientEmails?: string[];
  userId: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const ProjectSchema: Schema = new Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },
    description: {
      type: String,
      trim: true,
    },
    url: {
      type: String,
      trim: true,
    },
    urls: {
      type: [String],
      default: [],
    },
    devUrl: {
      type: String,
      trim: true,
    },
    liveUrl: {
      type: String,
      trim: true,
    },
    socialLinks: socialLinksSchemaDefinition,
    socialsToolbarVisible: {
      type: Boolean,
      default: true,
    },
    techStack: techStackSchemaDefinition,
    marketingStack: marketingStackSchemaDefinition,
    platformStacks: platformStacksSchemaDefinition,
    projectType: {
      type: String,
      enum: ['internal', 'client', 'client-admin'],
      required: true,
      default: 'client',
    },
    category: {
      type: String,
      enum: ['website', 'store', 'app', 'generic'],
      required: true,
      default: 'generic',
    },
    color: {
      type: String,
      required: true,
      default: '#3b82f6', // blue-500
    },
    colorPalette: {
      type: [String],
      default: undefined,
    },
    fontPalette: {
      type: [String],
      default: undefined,
    },
    logo: {
      type: String,
      trim: true,
    },
    status: {
      type: String,
      enum: ['planning', 'in-development', 'launched', 'in-review', 'completed'],
      default: 'planning',
    },
    completedAt: {
      type: Date,
      required: false,
    },
    endDate: {
      type: Date,
      required: false,
    },
    estimatedHours: {
      type: Number,
      min: 0,
    },
    assignedTo: {
      type: String,
      trim: true,
    },
    assignedToEmployeeId: {
      type: Schema.Types.ObjectId,
      ref: 'Employee',
    },
    assignedToEmployeeIds: {
      type: [Schema.Types.ObjectId],
      ref: 'Employee',
      default: [],
    },
    assignedToNames: {
      type: [String],
      default: [],
    },
    // Keep stages for backward compatibility during migration
    stages: [
      {
        name: {
          type: String,
          required: false,
          default: '',
          trim: true,
        },
        description: {
          type: String,
          trim: true,
        },
        startDate: {
          type: Date,
          required: true,
        },
        endDate: {
          type: Date,
          required: true,
        },
        estimatedHours: {
          type: Number,
          min: 0,
        },
        assignedTo: {
          type: String,
          trim: true,
        },
        status: {
          type: String,
          enum: ['planning', 'in-development', 'launched', 'in-review', 'active', 'complete'],
          default: 'planning',
        },
      },
    ],
    tasks: [
      {
        objectiveId: { type: Schema.Types.ObjectId },
        aiPlanId: { type: Schema.Types.ObjectId },
        acceptanceCriteria: { type: [String], default: undefined },
        dependencyTaskIds: { type: [Schema.Types.ObjectId], default: undefined },
        name: {
          type: String,
          required: false,
          default: '',
          trim: true,
        },
        description: {
          type: String,
          trim: true,
        },
        startDate: {
          type: Date,
          required: false,
        },
        endDate: {
          type: Date,
          required: false,
        },
        estimatedHours: {
          type: Number,
          min: 0,
        },
        assignedTo: {
          type: String,
          trim: true,
        },
        assignedToEmployeeId: {
          type: Schema.Types.ObjectId,
          ref: 'Employee',
        },
        assignedToEmployeeIds: {
          type: [Schema.Types.ObjectId],
          ref: 'Employee',
          default: [],
        },
        status: {
          type: String,
          enum: ['active', 'completed', 'in-review'],
          default: 'active',
        },
        completedAt: {
          type: Date,
          required: false,
        },
        recurrenceSeriesId: {
          type: String,
          trim: true,
        },
        recurrencePreset: {
          type: String,
          enum: ['daily', 'weekly', 'biweekly', 'monthly'],
        },
        createdByEmployeeId: {
          type: Schema.Types.ObjectId,
          ref: 'Employee',
        },
      },
    ],
    actionButtons: actionButtonsSchemaDefinition,
    clientPortalSlug: { type: String, trim: true },
    clientPortalToken: { type: String, trim: true },
    invitedClientEmails: { type: [String], default: [] },
    clientId: {
      type: Schema.Types.ObjectId,
      ref: 'Client',
      index: true,
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
  },
  {
    timestamps: true,
  }
);

// Migration logic has been moved to src/lib/utils/apiHelpers.ts

// Add indexes for better query performance
ProjectSchema.index({ userId: 1 });
ProjectSchema.index({ status: 1 });
ProjectSchema.index({ status: 1, completedAt: 1 });
ProjectSchema.index({ projectType: 1 });
ProjectSchema.index({ assignedToEmployeeId: 1 });
ProjectSchema.index({ assignedToEmployeeIds: 1 });
ProjectSchema.index({ 'tasks.assignedToEmployeeId': 1 });
ProjectSchema.index({ 'tasks.assignedToEmployeeIds': 1 });
ProjectSchema.index({ 'socialLinks.network': 1 });
ProjectSchema.index({ 'techStack.technologyId': 1 });
ProjectSchema.index({ 'marketingStack.toolId': 1 });
ProjectSchema.index({ createdAt: -1 });

const Project: Model<IProject> = mongoose.models.Project || mongoose.model<IProject>('Project', ProjectSchema);

export default Project;
