// api/sessionsApi.ts
//
// Devices & sign-ins (backend authentication/sessions_api.py). An account is signed
// in on one device at a time: signing in elsewhere signs the other device out and
// emails the account holder.

import client from './client';

export type SignInSession = {
    id: string;
    source: string;
    source_label: string;
    device: string;
    ip: string | null;
    signed_in_at: string | null;
    last_seen_at: string | null;
    signed_out_at: string | null;
    end_reason: 'LOGOUT' | 'REPLACED' | 'REVOKED' | 'REPORTED' | 'ADMIN' | null;
    end_reason_label: string | null;
    is_active: boolean;
    is_current: boolean;
};

export type MySessions = {
    current: string | null;
    active: SignInSession[];
    history: SignInSession[];
    one_device_rule: string;
};

export type TeamMemberPresence = {
    user: string;
    name: string;
    phone: string;
    role: string;
    /** ONLINE used the app recently · IDLE signed in, inactive · AWAY signed in to another business · OFFLINE */
    status: 'ONLINE' | 'IDLE' | 'AWAY' | 'OFFLINE';
    reason: string;
    device: string | null;
    source_label: string | null;
    last_seen_at: string | null;
    shift: { open: boolean; text: string } | null;
    /** Their current sign-in (null when signed out), its kind, and whether it's the desktop app with a
     *  device id, i.e. can be made the shop desktop. shop_device: it already is. */
    session: string | null;
    source: string | null;
    has_device_id: boolean;
    shop_device: boolean;
    /** Work this person's device last reported as not yet sent (null: none). */
    unsent: { total: number; items: { key: string; label: string; count: number }[]; reported_at: string | null; signed_in: boolean } | null;
};

export type TeamPresence = {
    entity: string;
    entity_title: string;
    online_minutes: number;
    counts: Record<'ONLINE' | 'IDLE' | 'AWAY' | 'OFFLINE', number>;
    people: TeamMemberPresence[];
    /** Desktops the admin approved as the shop desktop: they work offline, and keep cash sales
     *  on the device when the business is out of tokens. */
    shop_devices: { id: string; label: string; created: string; approved_by: string }[];
};

const URL = '/authentication/sessions';

const getMySessions = () => client.post(URL, { action: 'GetMySessions' });
const signOutSession = (session: string) => client.post(URL, { action: 'SignOutSession', session });
const signOutOtherDevices = () => client.post(URL, { action: 'SignOutOtherDevices' });
/** Ends this device's session on the server (called by AuthContext.logout). */
const logout = () => client.post(URL, { action: 'Logout' });
/** Business owner / admins: who in the business is online, idle or offline, and why. */
const getTeamPresence = () => client.post(URL, { action: 'GetTeamPresence' });

/** What this device holds unsent; staff devices alert the business's admins (utils/unsentReporter). */
const reportUnsent = (items: { key: string; label: string; count: number }[]) => client.post(URL, { action: 'ReportUnsentWork', items });

/** Business owner / admins: make the computer behind that desktop-app sign-in the shop desktop, or stop it being one. */
const approveShopDevice = (session: string) => client.post(URL, { action: 'ApproveShopDevice', session });
const removeShopDevice = (device: string) => client.post(URL, { action: 'RemoveShopDevice', device });

export default { getMySessions, signOutSession, signOutOtherDevices, logout, getTeamPresence, reportUnsent, approveShopDevice, removeShopDevice };
