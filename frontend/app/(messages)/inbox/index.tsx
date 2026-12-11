// app/(messages)/inbox/index.tsx — Messages: inbox (?message=<id> opens one), following (?tab=following).

import MessagesHub from '@/components/broadcasts/MessagesHub';

export default function InboxRoute() {
    return <MessagesHub />;
}
