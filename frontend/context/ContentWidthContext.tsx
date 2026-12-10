// context/ContentWidthContext.tsx
//
// The width screens actually get: the window minus the docked sidebar when it
// is open. List screens use it to choose cards (narrow) or a table (wide), so
// a 1024 px window with the 256 px sidebar open is treated as 768 px of room.

import React, { createContext, useContext } from 'react';
import { useWindowDimensions } from 'react-native';

const ContentWidthContext = createContext<number | null>(null);

export function ContentWidthProvider({ width, children }: { width: number; children: React.ReactNode }) {
    return <ContentWidthContext.Provider value={width}>{children}</ContentWidthContext.Provider>;
}

/** Width available to the current screen (window width outside the app shell). */
export function useContentWidth(): number {
    const shell = useContext(ContentWidthContext);
    const { width } = useWindowDimensions();
    return shell ?? width;
}
