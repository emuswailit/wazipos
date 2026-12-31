// app/(transport)/myMatatu/index.tsx: a matatu's owner registers it on their own, or under a sacco.

import OwnerDesk from '@/components/haulage/OwnerDesk';

export default function MyMatatuRoute() {
    return <OwnerDesk mode="matatu" />;
}
