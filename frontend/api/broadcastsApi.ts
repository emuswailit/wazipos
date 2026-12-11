// api/broadcastsApi.ts
//
// Broadcasts (backend broadcasts/services.py), POST /broadcasts/ {action}.
//   Everyone: follow businesses (and choose how they may contact you: app notifications,
//     SMS, email), the inbox of their messages, message details, stop / report.
//   A business's owner and admins: compose messages (title, description, picture, products,
//     a button link) to staff, followers, both or people picked by name, by app / SMS /
//     email, send now or schedule; see who got and read them.
// Stopping is always possible: in the app (Following, or any message) and from the
// "Stop messages" link in every email.

import type { ApiResponse } from 'apisauce';

import { appendToFormData, type PickedImage } from '@/components/common/imagePicker';
import client from './client';
import multipartClient from './multipartClient';

export type BroadcastStatus = 'DRAFT' | 'SCHEDULED' | 'SENDING' | 'SENT' | 'FAILED' | 'CANCELLED';
export type Audience = 'ALL' | 'STAFF' | 'FOLLOWERS' | 'SELECTED';

export interface Business {
    id: string;
    title: string;
    entity_type: string;
    town?: string | null;
    logo?: string | null;
    following?: boolean;
}

export interface FollowState {
    business: Business;
    following: boolean;
    allow_push: boolean;
    allow_sms: boolean;
    allow_email: boolean;
    since: string | null;
}

export interface BroadcastProduct {
    sku: string;
    product: string;
    title: string;
    price: string | null;
    image: string | null;
}

export interface InboxItem {
    id: string;
    title: string;
    snippet: string;
    image: string | null;
    business: Business;
    sent_at: string;
    read: boolean;
    reason: 'STAFF' | 'FOLLOWER';
    products_count: number;
}

export interface InboxMessage extends InboxItem {
    body: string;
    products: BroadcastProduct[];
    link_url: string;
    link_label: string;
    reported: boolean;
    follow: FollowState | null;
    unread: number;
}

export interface Broadcast {
    id: string;
    title: string;
    body: string;
    image: string | null;
    products: BroadcastProduct[];
    link_url: string;
    link_label: string;
    send_push: boolean;
    send_sms: boolean;
    send_email: boolean;
    sms_text: string;
    audience: Audience;
    audience_label: string;
    selected_users: string[];
    status: BroadcastStatus;
    status_label: string;
    scheduled_for: string | null;
    sent_at: string | null;
    created: string;
    created_by: string;
    sent_by: string | null;
    note: string;
    recipients_count: number;
    push_count: number;
    sms_count: number;
    email_count: number;
    sms_parts: number;
    tokens_charged: string;
    read_count?: number;
    reported_count?: number;
}

export interface Estimate {
    recipients: number;
    staff: number;
    followers: number;
    inbox: number;
    push: number;
    push_devices: number;
    sms: number;
    email: number;
    sms_text: string;
    sms_parts: number;
    sms_tokens: string;
    token_problem: string | null;
    demo: boolean;
}

export interface BroadcastDetail extends Broadcast {
    deliveries: { name: string; reason: 'STAFF' | 'FOLLOWER'; read: boolean; read_at: string | null; push: boolean; sms: boolean; email: boolean; reported: boolean }[];
    estimate?: Estimate;
}

export interface BroadcastHome {
    business: Business;
    audience: { staff: number; followers: number; followers_push: number; followers_sms: number; followers_email: number };
    sms_price: string;
    tokens: string | null;
    demo: boolean;
    limits: { per_day: number; schedule_days: number; products: number; title: number; body: number; sms: number };
    broadcasts: Broadcast[];
}

export interface AudiencePerson {
    id: string;
    name: string;
    reason: 'STAFF' | 'FOLLOWER';
    push: boolean;
    has_app: boolean;
    sms: boolean;
    email: boolean;
}

export interface BroadcastInput {
    id?: string;
    title: string;
    body: string;
    send_push: boolean;
    send_sms: boolean;
    send_email: boolean;
    sms_text?: string;
    audience: Audience;
    selected_users?: string[];
    products?: string[];
    link_url?: string;
    link_label?: string;
    remove_image?: boolean;
}

export const STATUS_META: Record<BroadcastStatus, { label: string; tone: 'success' | 'warning' | 'danger' | 'info' }> = {
    DRAFT: { label: 'Draft', tone: 'info' },
    SCHEDULED: { label: 'Scheduled', tone: 'warning' },
    SENDING: { label: 'Sending', tone: 'warning' },
    SENT: { label: 'Sent', tone: 'success' },
    FAILED: { label: 'Not sent', tone: 'danger' },
    CANCELLED: { label: 'Cancelled', tone: 'danger' },
};

const PATH = '/broadcasts/';
const call = (action: string, data: Record<string, any> = {}): Promise<ApiResponse<any>> => client.post(PATH, { action, ...data });

/** Save with a new picture: multipart; lists go as JSON strings (the server reads both). */
function saveWithImage(input: BroadcastInput, image: PickedImage): Promise<ApiResponse<any>> {
    const form = new FormData();
    form.append('action', 'SaveBroadcast');
    Object.entries(input).forEach(([k, v]) => {
        if (v === undefined || v === null) return;
        form.append(k, Array.isArray(v) ? JSON.stringify(v) : String(v));
    });
    appendToFormData(form, 'image', image); // web File / native {uri, name, type}
    return multipartClient.post(PATH, form) as any;
}

const broadcastsApi = {
    // ---- everyone
    findBusinesses: (q: string, type?: string) => call('FindBusinesses', { q, type }),
    follow: (entity: string, consent: { allow_push: boolean; allow_sms: boolean; allow_email: boolean }, source = 'app') =>
        call('Follow', { entity, ...consent, source }),
    unfollow: (entity: string) => call('Unfollow', { entity }),
    followStatus: (entity: string) => call('FollowStatus', { entity }),
    myFollows: () => call('MyFollows'),
    inbox: (f: { page?: number; unread?: boolean; q?: string; entity?: string } = {}) => call('Inbox', f),
    unreadCount: () => call('UnreadCount'),
    message: (id: string) => call('InboxMessage', { id }),
    markRead: (ids: string[] | 'all') => call('MarkRead', ids === 'all' ? { all: true } : { ids }),
    hide: (id: string) => call('HideMessage', { id }),
    report: (id: string, reason: string, stop = true) => call('ReportMessage', { id, reason, stop }),

    // ---- a business's admins
    home: () => call('BroadcastHome'),
    list: (status?: BroadcastStatus) => call('Broadcasts', { status }),
    detail: (id: string) => call('BroadcastDetail', { id }),
    people: (q?: string, kind?: 'STAFF' | 'FOLLOWER') => call('AudiencePeople', { q, kind }),
    products: (q?: string) => call('BroadcastProducts', { q }),
    estimate: (input: BroadcastInput) => call('EstimateBroadcast', input),
    save: (input: BroadcastInput, image?: PickedImage | null) => (image ? saveWithImage(input, image) : call('SaveBroadcast', input)),
    send: (id: string, scheduled_for?: string | null) => call('SendBroadcast', { id, scheduled_for: scheduled_for || undefined }),
    unschedule: (id: string) => call('UnscheduleBroadcast', { id }),
    copy: (id: string) => call('CopyBroadcast', { id }),
    remove: (id: string) => call('DeleteBroadcast', { id }),
};

export default broadcastsApi;

export const isOk = (res: any) => !!res?.ok && String(res?.data?.response_code) === '0';
export const errorOf = (res: any, fallback: string) => {
    const e = res?.data?.errors;
    return (Array.isArray(e) && e.length ? e.join(' ') : null) || res?.data?.response_message || res?.problem || fallback;
};
