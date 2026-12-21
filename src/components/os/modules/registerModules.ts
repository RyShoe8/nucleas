import { TEAM_SPACES } from '@/lib/os/shellNav';
import { TEAM, type TeamRole } from '@/lib/companies/teamRoles';
import { createElement } from 'react';
import { jobTarget } from '@/lib/os/workspaceRoutes';
import ModuleRegistry from '@/lib/os/moduleRegistry';
import type { ModuleDefinition } from '@/lib/os/types';
import dynamic from 'next/dynamic';
const OfficeModule = dynamic(() => import('./OfficeModule'));
const AttentionModule = dynamic(() => import('./AttentionModule'));
const TeamModule = dynamic(() => import('./TeamModule'));
const WorkModule = dynamic(() => import('./WorkModule'));
const JobModule = dynamic(() => import('./JobModule'));
const MeetingsModule = dynamic(() => import('./MeetingsModule'));
const TeamSpaceModule = dynamic(() => import('./teams/TeamSpaceModule'));
const DeskModule = dynamic(() => import('./teams/DeskModule'));
const GrowthModule = dynamic(() => import('./GrowthModule'));
const SettingsModule = dynamic(() => import('./SettingsModule'));
const VoiceModule = dynamic(() => import('./VoiceModule'));
const CompaniesModule = dynamic(() => import('./CompaniesModule'));
const CompanyModule = dynamic(() => import('./CompanyModule'));
const TodayModule = dynamic(() => import('./TodayModule'));
const IntegrationsModule = dynamic(() => import('./IntegrationsModule'));
const AssistantModule = dynamic(() => import('./AssistantModule'));
const AiSpendModule = dynamic(() => import('./AiSpendModule'));
const AiBudgetsModule = dynamic(() => import('./AiBudgetsModule'));
const AiRoutingModule = dynamic(() => import('./AiRoutingModule'));
const BuildingModule = dynamic(() => import('./BuildingModule'));
const JobsModule = dynamic(() => import('./JobsModule'));
const ToolsModule = dynamic(() => import('./ToolsModule'));
const CommsModule = dynamic(() => import('./CommsModule'));
const BrandVoiceModule = dynamic(() => import('./BrandVoiceModule'));
const ContentModule = dynamic(() => import('./ContentModule'));
const AnimationModule = dynamic(() => import('./AnimationModule'));
const ThreeDModule = dynamic(() => import('./ThreeDModule'));
const AudioModule = dynamic(() => import('./AudioModule'));
const VideoModule = dynamic(() => import('./VideoModule'));

/** Saved windows and older links can still name a job on another module. They show the one job window. */
function orJob(render: ModuleDefinition['render']): ModuleDefinition['render'] {
    return function JobOr(ctx) {
        const job = jobTarget(ctx.moduleId, ctx.payload);
        return job ? createElement(JobModule, { ...ctx, payload: job.payload }) : render(ctx);
    };
}

let registered = false;

/**
 * Register all Phase 1 OS modules. Safe to call multiple times.
 */
export function registerOsModules(): void {
    if (registered) return;
    registered = true;

    const baseMin = { width: 320, height: 220 };

    const definitions: ModuleDefinition[] = [
        {
            id: 'attention',
            title: 'Needs you',
            icon: '◉',
            defaultSize: { width: 600, height: 620 },
            minSize: { width: 340, height: 300 },
            canPopout: true,
            permissions: 'member',
            launcherHidden: true,
            render: () => createElement(AttentionModule),
        },
        {
            id: 'office',
            title: 'Office',
            icon: '⌂',
            defaultSize: { width: 1180, height: 820 },
            minSize: { width: 420, height: 360 },
            canPopout: true,
            permissions: 'member',
            render: ctx => createElement(OfficeModule, {windowId:ctx.windowId}),
        },
        {
            id: 'team',
            title: 'Team',
            launcherHidden: true,
            icon: '◈',
            defaultSize: { width: 1040, height: 760 },
            minSize: { width: 480, height: 360 },
            canPopout: true,
            permissions: 'member',
            render: (ctx) => createElement(TeamModule, ctx),
        },
        {
            id: 'team-space',
            title: 'Team space',
            icon: '◈',
            defaultSize: { width: 1180, height: 820 },
            minSize: { width: 420, height: 360 },
            canPopout: true,
            permissions: 'member',
            launcherHidden: true,
            windowTitle: (payload) => TEAM_SPACES.find(s => s.id === payload?.space)?.label ?? undefined,
            render: (ctx) => createElement(TeamSpaceModule, ctx),
        },
        {
            id: 'desk',
            title: 'Desk',
            icon: '◉',
            defaultSize: { width: 1240, height: 860 },
            minSize: { width: 420, height: 420 },
            canPopout: true,
            permissions: 'member',
            launcherHidden: true,
            windowTitle: (payload) => payload?.role && payload.role in TEAM ? `${payload.employeeName || TEAM[payload.role as TeamRole].name} desk` : undefined,
            render: orJob((ctx) => createElement(DeskModule, ctx)),
        },
        {
            id: 'work',
            title: 'Work',
            icon: '▤',
            defaultSize: { width: 1000, height: 720 },
            minSize: { width: 480, height: 360 },
            canPopout: true,
            permissions: 'member',
            windowTitle: (payload) => payload?.view === 'review' ? 'Needs you' : TEAM_SPACES.find(s => s.id === payload?.space)?.label ?? undefined,
            render: orJob((ctx) => createElement(WorkModule, ctx)),
        },
        {
            id: 'job',
            title: 'Job',
            icon: '▤',
            defaultSize: { width: 1000, height: 820 },
            minSize: { width: 360, height: 360 },
            canPopout: true,
            permissions: 'member',
            launcherHidden: true,
            windowTitle: (payload) => payload?.jobTitle || undefined,
            render: (ctx) => createElement(JobModule, ctx),
        },
        {
            id: 'growth',
            title: 'Growth',
            icon: '↗',
            defaultSize: { width: 1000, height: 720 },
            minSize: { width: 480, height: 360 },
            canPopout: true,
            permissions: 'member',
            launcherHidden: true,
            render: () => createElement(GrowthModule),
        },
        {
            id: 'settings',
            title: 'Settings',
            icon: '⚙',
            defaultSize: { width: 900, height: 700 },
            minSize: { width: 480, height: 360 },
            canPopout: true,
            permissions: 'admin',
            render: ctx => createElement(SettingsModule,{key:ctx.payload?.section,initialSection:ctx.payload?.section}),
        },
        {
            id: 'today',
            title: 'Today',
            launcherHidden: true,
            icon: '☀️',
            defaultSize: { width: 980, height: 560 },
            minSize: { width: 520, height: 320 },
            canPopout: true,
            permissions: 'member',
            render: () => createElement(TodayModule),
        },
        {
            id: 'companies',
            title: 'Companies',
            icon: '🏢',
            defaultSize: { width: 560, height: 520 },
            minSize: baseMin,
            canPopout: true,
            permissions: 'member',
            render: () => createElement(CompaniesModule),
        },
        {
            id: 'company',
            title: 'Company',
            icon: '🏢',
            defaultSize: { width: 1040, height: 760 },
            minSize: { width: 480, height: 360 },
            canPopout: true,
            permissions: 'member',
            launcherHidden: true,
            windowTitle: (payload) => payload?.companyName,
            render: orJob((ctx) => createElement(CompanyModule, ctx)),
        },
        {
            id: 'assistant',
            title: 'Ask Nucleas',
            icon: '✨',
            defaultSize: { width: 640, height: 640 },
            minSize: { width: 400, height: 360 },
            canPopout: true,
            permissions: 'member',
            render: (ctx) => createElement(AssistantModule, { payload: ctx.payload }),
        },
        {
            id: 'ai-budgets',
            title: 'AI Budgets',
            icon: '$',
            defaultSize: { width: 560, height: 580 },
            minSize: { width: 360, height: 320 },
            canPopout: true,
            permissions: 'admin',
            launcherHidden: true,
            render: () => createElement(AiBudgetsModule),
        },
        {
            id: 'ai-spend',
            title: 'AI Spend',
            icon: '💸',
            defaultSize: { width: 820, height: 640 },
            minSize: { width: 480, height: 360 },
            canPopout: true,
            permissions: 'admin',
            launcherHidden: true,
            render: () => createElement(AiSpendModule),
        },
        {
            id: 'ai-routing',
            title: 'AI Engine',
            icon: '🧭',
            defaultSize: { width: 820, height: 640 },
            minSize: { width: 520, height: 360 },
            canPopout: true,
            permissions: 'admin',
            launcherHidden: true,
            render: () => createElement(AiRoutingModule),
        },
        {
            id: 'building',
            title: 'Building',
            icon: '🏗️',
            defaultSize: { width: 1040, height: 760 },
            minSize: { width: 440, height: 320 },
            canPopout: true,
            permissions: 'member',
            launcherHidden: true,
            render: () => createElement(BuildingModule),
        },
        {
            id: 'mail',
            title: 'Comms',
            icon: '✉️',
            defaultSize: { width: 1120, height: 720 },
            minSize: { width: 640, height: 400 },
            canPopout: true,
            permissions: 'manager',
            launcherHidden: true,
            render: (ctx) => ctx.payload?.view === 'meetings' ? createElement(MeetingsModule) : createElement(CommsModule, { payload: { ...ctx.payload, view: ctx.payload?.view === 'setup' ? 'setup' : 'email' } }),
        },
        {
            id: 'meeting',
            title: 'Meetings',
            icon: '🎙',
            defaultSize: { width: 1080, height: 740 },
            minSize: { width: 390, height: 420 },
            canPopout: false,
            permissions: 'member',
            render: () => createElement(MeetingsModule),
        },
        {
            // Social replies, mentions and DMs. Anyone can open it: what they see is decided per inbox.
            id: 'comms',
            title: 'Comms',
            icon: '💬',
            defaultSize: { width: 1160, height: 740 },
            minSize: { width: 640, height: 400 },
            canPopout: true,
            permissions: 'member',
            render: (ctx) => createElement(CommsModule, { payload: ctx.payload }),
        },
        {
            id: 'brand-voice',
            title: 'Brand voice',
            icon: '🗣️',
            defaultSize: { width: 760, height: 660 },
            minSize: { width: 460, height: 360 },
            canPopout: true,
            permissions: 'member',
            launcherHidden: true,
            windowTitle: (payload) => (payload?.companyName ? `${payload.companyName} · Voice` : undefined),
            render: (ctx) => createElement(BrandVoiceModule, ctx),
        },
        {
            id: 'marketing',
            title: 'Marketing',
            icon: '📣',
            defaultSize: { width: 800, height: 660 },
            minSize: { width: 460, height: 320 },
            canPopout: true,
            permissions: 'member',
            launcherHidden: true,
            render: (ctx) => createElement(JobsModule, { categories: ['marketing', 'outreach'], title: 'Marketing', initialCompanyId: ctx.payload?.companyId, initialKind: ctx.payload?.kind, initialView: ctx.payload?.view, initialWatchId: ctx.payload?.watchId, initialWatchBrief: ctx.payload?.watchBrief }),
        },
        {
            id: 'content',
            title: 'Content',
            icon: '✍️',
            defaultSize: { width: 800, height: 660 },
            minSize: { width: 460, height: 320 },
            canPopout: true,
            permissions: 'member',
            launcherHidden: true,
            render: (ctx) => createElement(ContentModule, { key:[ctx.payload?.tab,ctx.payload?.companyId,ctx.payload?.articleId].join(':'), initialTab: ctx.payload?.tab, initialCompanyId: ctx.payload?.companyId, initialArticleId:ctx.payload?.articleId }),
        },
        {
            id: 'three-d', title: '3D Studio', icon: '🧊',
            defaultSize: { width: 1200, height: 820 }, minSize: { width: 360, height: 480 },
            canPopout: true, permissions: 'member', launcherHidden: true,
            render: (ctx) => createElement(ThreeDModule, {payload:ctx.payload}),
        },
        {
            id: 'animation', title: 'Animation Studio', icon: '🎞️',
            defaultSize: { width: 1200, height: 820 }, minSize: { width: 360, height: 480 },
            canPopout: true, permissions: 'member', launcherHidden: true,
            render: (ctx) => createElement(AnimationModule, { payload: ctx.payload }),
        },
        {
            id: 'video', title: 'Video Studio', icon: '🎬',
            windowTitle: (payload) => payload?.editor==='effectcraft'?'Motion Graphics':'Video Studio',
            defaultSize: { width: 1280, height: 850 }, minSize: { width: 360, height: 480 },
            canPopout: true, permissions: 'member', launcherHidden: true,
            render: (ctx) => createElement(VideoModule, { windowId: ctx.windowId, payload: ctx.payload }),
        },
        {
            id: 'audio', title: 'Audio Studio', icon: '🎧',
            defaultSize: { width: 980, height: 800 }, minSize: { width: 360, height: 420 },
            canPopout: true, permissions: 'member', launcherHidden: true,
            render: (ctx) => createElement(AudioModule, { windowId: ctx.windowId, payload: ctx.payload }),
        },
        {
            id: 'tools',
            title: 'Tools',
            icon: '🧰',
            defaultSize: { width: 680, height: 640 },
            minSize: { width: 340, height: 420 },
            canPopout: true,
            permissions: 'member',
            render: (ctx) => createElement(ToolsModule, ctx),
        },
        {
            id: 'integrations',
            title: 'Integrations',
            icon: '🔌',
            defaultSize: { width: 720, height: 560 },
            minSize: { width: 480, height: 320 },
            canPopout: true,
            permissions: 'member',
            launcherHidden: true,
            windowTitle: (payload) => (payload?.companyName ? `${payload.companyName} · Integrations` : undefined),
            render: (ctx) => createElement(IntegrationsModule, ctx),
        },
        {
            id: 'voice',
            title: 'Talk',
            icon: '🎙️',
            defaultSize: { width: 420, height: 360 },
            minSize: baseMin,
            canPopout: false,
            permissions: 'member',
            launcherHidden: true,
            render: () => createElement(VoiceModule),
        },
    ];

    definitions.forEach((d) => ModuleRegistry.register(d));
}
