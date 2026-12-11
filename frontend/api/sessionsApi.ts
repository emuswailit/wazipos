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
};

export type TeamPresence = {
    entity: string;
    entity_title: string;
    online_minutes: number;
    counts: Record<'ONLINE' | 'IDLE' | 'AWAY' | 'OFFLINE', number>;
    people: TeamMemberPresence[];
};

const URL = '/authentication/sessions';

const getMySessions = () => client.post(URL, { action: 'GetMySessions' });
const signOutSession = (session: string) => client.post(URL, { action: 'SignOutSession', session });
const signOutOtherDevices = () => client.post(URL, { action: 'SignOutOtherDevices' });
/** Ends this device's session on the server (called by AuthContext.logout). */
const logout = () => client.post(URL, { action: 'Logout' });
/** Business owner / admins: who in the business is online, idle or offline, and why. */
const getTeamPresence = () => client.post(URL, { action: 'GetTeamPresence' });

export default { getMySessions, signOutSession, signOutOtherDevices, logout, getTeamPresence };
