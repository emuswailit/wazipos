// api/assistantApi.ts
//
// WaziPOS AI — POST /assistant/ {action, …}. Backend: assistant/services.py (actions),
// engine.py (answering, pricing, daily check), tools.py (what it may read per business type).
// A question is answered in the background: ask() returns the pending turn, then poll chat().

import client from './client';
import { errorOf, isOk } from './farmsApi';

async function call<T = any>(action: string, data: Record<string, any> = {}): Promise<T> {
    const res: any = await client.post('/assistant/', { action, ...data });
    if (isOk(res)) return res.data?.result as T;
    throw new Error(errorOf(res, 'Something went wrong.'));
}

export type Tier = 'STANDARD' | 'ECONOMY';

export interface TierInfo {
    value: Tier;
    label: string;
    hint: string;
    reserve: string;
    affordable: boolean;
}
export interface ChatInfo {
    id: string;
    kind: 'CHAT' | 'CHECK';
    title: string;
    tier: Tier;
    turns: number;
    tokens_charged: string;
    updated: string | null;
}
export interface Turn {
    id: string;
    question: string;
    answer: string;
    status: 'PENDING' | 'DONE' | 'FAILED';
    error: string;
    tier: Tier;
    tools_used: string[];
    tokens_charged: string;
    free: boolean;
    created: string | null;
    finished_at: string | null;
}
export interface Watch {
    daily_check: boolean;
    tier: Tier;
    sms_urgent: boolean;
    last_check_on: string | null;
    last_result: string;
}
export interface AssistantHome {
    entity: { id: string; title: string; entity_type: string; demo: boolean };
    tiers: TierInfo[];
    balance: string;
    free_left: number;
    spent_today: string;
    daily_cap: string;
    chats: ChatInfo[];
    suggestions: string[];
    watch: Watch;
}
export interface ChatView {
    chat: ChatInfo;
    turns: Turn[];
    pending: boolean;
}

const assistantApi = {
    home: () => call<AssistantHome>('GetAssistantHome'),
    chat: (chat: string) => call<ChatView>('GetAssistantChat', { chat }),
    ask: (question: string, tier: Tier, chat?: string | null) => call<{ chat: ChatInfo; turn: Turn }>('AskAssistant', { question, tier, chat: chat || undefined }),
    deleteChat: (chat: string) => call('DeleteAssistantChat', { chat }),
    saveWatch: (w: Partial<Pick<Watch, 'daily_check' | 'tier' | 'sms_urgent'>>) => call<Watch>('SaveAssistantWatch', w),
    checkNow: () => call<{ chat: ChatInfo; turn: Turn }>('RunAssistantCheck'),
};

export default assistantApi;
