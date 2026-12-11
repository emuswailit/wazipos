// app/(transport)/transport/index.tsx — Transport console for saccos and transport companies
// (routes and fares, vehicles, crew, trips, takings, dues, intercity). ?tab= picks the tab.

import TransportConsole from '@/components/transport/TransportConsole';

export default function TransportRoute() {
    return <TransportConsole />;
}
