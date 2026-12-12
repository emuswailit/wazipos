// app/(farm)/farm/index.tsx — the farm console (?tab= picks the tab): today, projects, poultry,
// dairy, crops, store & agrovets, produce & sales, tasks & plots, money & books.

import FarmConsole from '@/components/farm/FarmConsole';

export default function FarmRoute() {
    return <FarmConsole />;
}
