import { TEAM_SPACES } from '@/lib/os/shellNav';
import { TEAM, type TeamRole } from '@/lib/companies/teamRoles';
import { createElement } from 'react';
import { jobTarget } from '@/lib/os/workspaceRoutes';
import ModuleRegistry from '@/lib/os/moduleRegistry';
import type { ModuleDefinition } from '@/lib/os/types';
import dynamic from 'next/dynamic';
const OfficeModule = dynamic(() => import('./OfficeModule'));
const WorkModule = dynamic(() => import('./WorkModule'));
const JobModule = dynamic(() => import('./JobModule'));
const TeamSpaceModule = dynamic(() => import('./teams/TeamSpaceModule'));
const DeskModule = dynamic(() => import('./teams/DeskModule'));
const SettingsModule = dynamic(() => import('./SettingsModule'));
const CompaniesModule = dynamic(() => import('./CompaniesModule'));
const CompanyModule = dynamic(() => import('./CompanyModule'));
const AssistantModule = dynamic(() => import('./AssistantModule'));
const ToolsModule = dynamic(() => import('./ToolsModule'));
const CommsModule = dynamic(() => import('./CommsModule'));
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
 * Every window there is: ten, plus the four studios. A window that was merged away keeps its links through
 * RETIRED_WINDOWS in workspaceRoutes. Safe to call multiple times.
 */
export function registerOsModules(): void {
    if (registered) return;
    registered = true;

    const baseMin = { width: 320, height: 220 };

    const definitions: ModuleDefinition[] = [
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
            // Without a company it is the list of all of them.
            id: 'company',
            title: 'Companies',
            icon: '🏢',
            defaultSize: { width: 1040, height: 760 },
            minSize: { width: 480, height: 360 },
            canPopout: true,
            permissions: 'member',
            windowTitle: (payload) => payload?.companyName || (payload?.companyId ? 'Company' : undefined),
            render: orJob((ctx) => ctx.payload?.companyId ? createElement(CompanyModule, ctx) : createElement(CompaniesModule, { key: ctx.payload?.view, view: ctx.payload?.view, section: ctx.payload?.section })),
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
            // Email, social, team chat and meetings. Anyone can open it: what they see is decided per inbox.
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
    ];

    definitions.forEach((d) => ModuleRegistry.register(d));
}
