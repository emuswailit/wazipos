// components/shoppers/AdjacentShopsScreen.desktop.tsx — desktop console only
//
// In a business session the console's home is the launcher (components/console/ConsoleShell),
// drawn over the Shopping tab. The tab's shop finder is not mounted under it: on a till it
// would look up the location and nearby shops for nothing, and when offline its "Couldn't
// load shops" dialog would pop up over the sale. Shoppers, and the Shop front screen, get the
// usual screen (this module imports the one it stands in for: metro.config.js allows that).

import React from 'react';
import { View } from 'react-native';

import { useAuth } from '@/context/AuthContext';
import { businessTypeOf } from '@/utils/navigationData';

import AdjacentShopsScreenWeb from './AdjacentShopsScreen';

export default function AdjacentShopsScreen(props: { showDashboardButton?: boolean } = {}) {
    const { user, theme } = useAuth();
    if (props.showDashboardButton && businessTypeOf(user)) return <View style={{ flex: 1, backgroundColor: theme.background }} />;
    return <AdjacentShopsScreenWeb {...props} />;
}
