'use client';
import AppSections from './AppSections';
import dynamic from 'next/dynamic';
const AiRoutingModule = dynamic(() => import('./AiRoutingModule'));
const AiBudgetsModule = dynamic(() => import('./AiBudgetsModule'));
const AiSpendModule = dynamic(() => import('./AiSpendModule'));
const OrganizationProfile = dynamic(() => import('./OrganizationSettings').then(m => m.OrganizationProfile));
const TeammateSettings = dynamic(() => import('./TeammateSettings'));
const OrganizationPeople = dynamic(() => import('./OrganizationSettings').then(m => m.OrganizationPeople));
const Health=dynamic(()=>import('./SystemHealth'));
export default function SettingsModule({initialSection}:{initialSection?:string}) {
    return <AppSections initialSection={initialSection} layout="settings" title="Settings" sections={[
        { id: 'organization', label: 'Organization', icon: 'companies', detail: 'Name and email domain', scroll: 'module', render: () => <OrganizationProfile /> },
        { id: 'people', label: 'People', icon: 'people', detail: 'Members, access and invitations', scroll: 'module', render: () => <OrganizationPeople /> },
        { id: 'teammates', label: 'Teammates', icon: 'ask', detail: 'Names and office behaviour', scroll: 'module', render: () => <TeammateSettings /> },
        {id:'health',label:'System health',icon:'analytics',detail:'Voice, connections and work',render:()=> <Health/>},
        { id: 'engine', label: 'AI Engine', icon: 'settings', detail: 'Models and routing', scroll: 'module', render: () => <AiRoutingModule embedded /> },
        { id: 'budgets', label: 'Budgets', icon: 'work', detail: 'Limits and balances', scroll: 'module', render: () => <AiBudgetsModule /> },
        { id: 'spend', label: 'Spend', icon: 'analytics', detail: 'Usage and daily costs', scroll: 'module', render: () => <AiSpendModule embedded /> },
    ]} />;
}
