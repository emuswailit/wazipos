// app/(admin)/agentNetwork/index.tsx — Agent desk (active agents).

import RoleGate from '@/components/agents/RoleGate';
import AgentDesk from '@/components/network/AgentDesk';

export default function AgentNetworkRoute() {
    return (
        <RoleGate role="agent">
            <AgentDesk />
        </RoleGate>
    );
}
