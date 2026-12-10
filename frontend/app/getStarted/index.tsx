// app/getStarted/index.tsx — the sign-up wizard after the account exists (components/onboarding/GetStartedWizard):
// phone code → optional business → optional collection account (IPRS) → email → done (WaziPOS is emailed).
// Open to every signed-in person (not in the menu, so routeAccess never blocks it).

import GetStartedWizard from '@/components/onboarding/GetStartedWizard';

export default function GetStartedRoute() {
    return <GetStartedWizard />;
}
