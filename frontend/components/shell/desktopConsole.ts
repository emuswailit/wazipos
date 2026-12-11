// components/shell/desktopConsole.ts
//
// The desktop console's frames, for app/_layout.tsx. Everywhere but the desktop app this is
// null and the usual shell is used. The desktop build swaps in desktopConsole.desktop.tsx
// (metro.config.js), which brings the touch console (components/console).

import type React from 'react';

export interface DesktopConsoleFrames {
    /** Signed-in frame: rail, top bar, launcher, scanner, settings. */
    SignedIn: React.ComponentType<{ children: React.ReactNode; routeBlocked?: boolean }>;
    /** Signed-out frame around sign-in / sign-up. */
    Auth: React.ComponentType<{ children: React.ReactNode }>;
}

export const DesktopConsole: DesktopConsoleFrames | null = null;
