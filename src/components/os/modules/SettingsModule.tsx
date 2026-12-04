'use client';
import AppSections from './AppSections';
import dynamic from 'next/dynamic';
const AiRoutingModule = dynamic(() => import('./AiRoutingModule'));
const AiBudgetsModule = dynamic(() => import('./AiBudgetsModule'));
const AiSpendModule = dynamic(() => import('./AiSpendModule'));
export default function SettingsModule() {
    return <AppSections layout="settings" title="Settings" sections={[
        { id: 'engine', label: 'AI Engine', icon: 'settings', detail: 'Models and routing', scroll: 'module', render: () => <AiRoutingModule embedded /> },
        { id: 'budgets', label: 'Budgets', icon: 'work', detail: 'Limits and balances', scroll: 'module', render: () => <AiBudgetsModule /> },
        { id: 'spend', label: 'Spend', icon: 'analytics', detail: 'Usage and daily costs', scroll: 'module', render: () => <AiSpendModule embedded /> },
    ]} />;
}
