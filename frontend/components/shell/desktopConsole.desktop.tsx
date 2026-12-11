// components/shell/desktopConsole.desktop.tsx — desktop build only (see desktopConsole.ts)

import AuthFrame from '@/components/console/AuthFrame';
import ConsoleShell from '@/components/console/ConsoleShell';

import type { DesktopConsoleFrames } from './desktopConsole';

export const DesktopConsole: DesktopConsoleFrames | null = { SignedIn: ConsoleShell, Auth: AuthFrame };
