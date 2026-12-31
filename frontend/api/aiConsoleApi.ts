// api/aiConsoleApi.ts
//
// WaziPOS AI console — POST /ai-console/ {action, …}; uploads POST /ai-console/upload/ (multipart
// "file"); files the AI made GET /ai-console/files/<id>/. Backend: aiconsole/ (services.py actions,
// engine.py answering and charging). Every signed-in user; paid from their own WaziPOS AI tokens,
// or — for a business's owner / admins — the business's tokens. A question is answered in the
// background: ask() returns at once, then poll chat() (a running answer streams in as it's written).

import { Platform } from 'react-native';

import client from './client';
import { errorOf, isOk } from './farmsApi';
import multipartClient from './multipartClient';

export const API_BASE = 'https://api.wazipos.co.ke/api/v1';

export class ConsoleCallError extends Error {
    needTokens: boolean;
    constructor(message: string, needTokens = false) {
        super(message);
        this.needTokens = needTokens;
    }
}

async function call<T = any>(action: string, data: Record<string, any> = {}): Promise<T> {
    const res: any = await client.post('/ai-console/', { action, ...data });
    if (isOk(res)) return res.data?.result as T;
    const errors: string[] = res?.data?.errors ?? [];
    throw new ConsoleCallError(errorOf(res, 'Something went wrong.'), errors.includes('NEED_TOKENS'));
}

export type ConsoleTier = 'ECONOMY' | 'STANDARD' | 'ADVANCED';
export type Payer = 'USER' | 'ENTITY';

export interface TokenPack {
    code: string;
    label: string;
    kes: string;
    pay_kes: string;
    bonus: string;
    tokens: string;
}
/** `days`: how long tokens last. The rest: the next of the person's tokens to expire, null when none have a date. */
export interface TokenExpiry {
    days: number;
    tokens: string | null;
    expires_at: string | null;
}
export interface ConsoleHome {
    balance: string;
    expiry?: TokenExpiry;
    business: { id: string; title: string; balance: string; spendable: string } | null;
    wallet: { open: boolean; account: string | null };
    phone: string;
    spent_today: string;
    daily_cap: string;
    markup: string;
    tiers: { value: ConsoleTier; label: string; hint: string; model: string }[];
    chats: ChatRow[];
    pricing: { token_kes: string; packs: TokenPack[]; custom: { min: string; max: string }; test_discount_pct: string; token_days?: number };
    limits: { max_file_mb: number; max_files: number };
}
export interface ChatRow {
    id: string;
    title: string;
    tier: ConsoleTier;
    turns: number;
    tokens_charged: string;
    updated: string | null;
}
export interface ConsoleFile {
    id: string;
    name: string;
    kind: 'IMAGE' | 'DOCUMENT' | 'DATA';
    mime: string;
    size: number;
    origin: 'UPLOAD' | 'GENERATED';
}
export interface ConsoleTurn {
    id: string;
    question: string;
    files: { id: string; name: string; kind: string }[];
    answer: string;
    activity: string[];
    outputs: ConsoleFile[];
    status: 'PENDING' | 'AWAITING_UPGRADE' | 'DONE' | 'FAILED' | 'CANCELLED';
    error: string;
    /** Set while a running answer has been asked to stop. */
    stopping?: boolean;
    /** Set while the AI waits for the person to allow a stronger model. */
    upgrade?: { from: ConsoleTier; to: ConsoleTier; from_label: string; to_label: string; reason: string; need: string; used: string };
    tier: ConsoleTier;
    payer: Payer;
    web_searches: number;
    tokens_charged: string;
    created: string | null;
    finished_at: string | null;
}
export interface ChatView {
    chat: ChatRow;
    turns: ConsoleTurn[];
    pending: boolean;
    awaiting: boolean;
    long: boolean;
}
export interface Purchase {
    method: 'MOBILE' | 'WALLET';
    payment_id?: string;
    reference_number?: string;
    transaction?: string;
    status: string;
    kes: string;
    tokens: string;
    bonus?: string;
    description?: string | null;
    balance?: string;
}
export interface LedgerRow {
    id: string;
    kind: string;
    tokens: string;
    balance_after: string;
    note: string;
    created: string | null;
}

/** A file picked on web (File) or native ({uri, name, mimeType}). */
export type PickedFile = { name: string; size?: number; mimeType?: string; uri: string; file?: File };

async function upload(f: PickedFile): Promise<ConsoleFile> {
    const form = new FormData();
    if (Platform.OS === 'web' && f.file) form.append('file', f.file, f.name);
    else form.append('file', { uri: f.uri, name: f.name, type: f.mimeType || 'application/octet-stream' } as any);
    const res: any = await multipartClient.post('/ai-console/upload/', form, { timeout: 120000 } as any);
    if (isOk(res)) return res.data?.file as ConsoleFile;
    throw new ConsoleCallError(errorOf(res, 'The file could not be uploaded.'));
}

const aiConsoleApi = {
    home: () => call<ConsoleHome>('GetConsoleHome'),
    chat: (chat: string) => call<ChatView>('GetConsoleChat', { chat }),
    ask: (question: string, tier: ConsoleTier, payer: Payer, chat: string | null, files: string[]) =>
        call<{ chat: ChatRow; turn: string; estimate: string }>('AskConsole', { question, tier, payer, files, ...(chat ? { chat } : {}) }),
    deleteChat: (chat: string) => call('DeleteConsoleChat', { chat }),
    renameChat: (chat: string, title: string) => call<ChatRow>('RenameConsoleChat', { chat, title }),
    deleteFile: (file: string) => call('DeleteConsoleFile', { file }),
    upload,
    ledger: (page = 1) => call<{ page: number; count: number; results: LedgerRow[] }>('GetUserTokens', { page }),
    buyMobile: (body: { pack?: string; amount?: number }, phone: string) => call<Purchase>('BuyUserTokens', { ...body, phone, method: 'MOBILE' }),
    buyFromWallet: (body: { pack?: string; amount?: number }) => call<Purchase>('BuyUserTokens', { ...body, method: 'WALLET' }),
    confirmWallet: (transaction: string, otp: string) => call<Purchase>('ConfirmWalletTokens', { transaction, otp }),
    resendWalletOtp: (transaction: string) => call('ResendWalletTokensOtp', { transaction }),
    refreshTopUp: (payment_id: string) => call<Purchase>('RefreshUserTopUp', { payment_id }),
    resolveUpgrade: (turn: string, decision: 'ACCEPT' | 'REJECT' | 'CANCEL') => call<{ turn: string; status: string }>('ResolveConsoleUpgrade', { turn, decision }),
    cancelTurn: (turn: string) => call<{ turn: string; status: string }>('CancelConsoleTurn', { turn }),
    fileUrl: (id: string) => `${API_BASE}/ai-console/files/${id}/`,
};

export default aiConsoleApi;
