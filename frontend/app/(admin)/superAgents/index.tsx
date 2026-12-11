// app/(admin)/superAgents/index.tsx — Admin → Super agents (WaziPOS admins): the agent network.

import RoleGate from '@/components/agents/RoleGate';
import AdminSuperAgents from '@/components/network/AdminSuperAgents';

export default function SuperAgentsRoute() {
    return (
        <RoleGate role="admin">
            <AdminSuperAgents />
        </RoleGate>
    );
}
