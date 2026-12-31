// utils/i18n/sw/index.ts — the Swahili dictionary: English text -> Kiswahili.
//
// One file per area of the app so each stays readable; they're merged here. common.ts holds
// shared words, sign-in, the menu and home; shared.ts other texts used in several areas.
// Keep {placeholders} exactly as in the English.

import common from './common';
import accountSw from './account';
import accountsSw from './accounts';
import adminSw from './admin';
import agentsSw from './agents';
import appSw from './app';
import assistantSw from './assistant';
import authSw from './auth';
import billingSw from './billing';
import boutiqueSw from './boutique';
import broadcastsSw from './broadcasts';
import businessSw from './business';
import charityConsoleSw from './charityConsole';
import churchSw from './church';
import communitySw from './community';
import consoleSw from './console';
import contextSw from './context';
import creditSw from './credit';
import deliveriesSw from './deliveries';
import deliveryTeamSw from './deliveryTeam';
import distributorsSw from './distributors';
import entitiesSw from './entities';
import eventsSw from './events';
import faresSw from './fares';
import farmSw from './farm';
import fulfilmentSw from './fulfilment';
import haulageSw from './haulage';
import matatusSw from './matatus';
import homeSw from './home';
import hooksSw from './hooks';
import hospitalSw from './hospital';
import hotelsSw from './hotels';
import identitySw from './identity';
import insuranceSw from './insurance';
import jobsSw from './jobs';
import kitSw from './kit';
import legalSw from './legal';
import manufacturersSw from './manufacturers';
import moreSw from './more';
import networkSw from './network';
import onboardersSw from './onboarders';
import onboardingSw from './onboarding';
import payoutsSw from './payouts';
import restaurantsSw from './restaurants';
import retailersSw from './retailers';
import ridesSw from './rides';
import saccoConsoleSw from './saccoConsole';
import saccoLoansSw from './saccoLoans';
import salonsSw from './salons';
import servicesSw from './services';
import sharedSw from './shared';
import shopguardSw from './shopguard';
import shoppersSw from './shoppers';
import shoppingSw from './shopping';
import skusSw from './skus';
import staffSw from './staff';
import stocktakesSw from './stocktakes';
import tabsSw from './tabs';
import taxesSw from './taxes';
import transportSw from './transport';
import utilsSw from './utils';
import walletSw from './wallet';
import wholesalersSw from './wholesalers';
import wifiSw from './wifi';

const SW: Record<string, string> = {
    ...accountSw,
    ...accountsSw,
    ...adminSw,
    ...agentsSw,
    ...appSw,
    ...assistantSw,
    ...authSw,
    ...billingSw,
    ...boutiqueSw,
    ...broadcastsSw,
    ...businessSw,
    ...charityConsoleSw,
    ...churchSw,
    ...communitySw,
    ...consoleSw,
    ...contextSw,
    ...creditSw,
    ...deliveriesSw,
    ...deliveryTeamSw,
    ...distributorsSw,
    ...entitiesSw,
    ...eventsSw,
    ...faresSw,
    ...farmSw,
    ...fulfilmentSw,
    ...haulageSw,
    ...matatusSw,
    ...homeSw,
    ...hooksSw,
    ...hospitalSw,
    ...hotelsSw,
    ...identitySw,
    ...insuranceSw,
    ...jobsSw,
    ...kitSw,
    ...legalSw,
    ...manufacturersSw,
    ...moreSw,
    ...networkSw,
    ...onboardersSw,
    ...onboardingSw,
    ...payoutsSw,
    ...restaurantsSw,
    ...retailersSw,
    ...ridesSw,
    ...saccoConsoleSw,
    ...saccoLoansSw,
    ...salonsSw,
    ...servicesSw,
    ...sharedSw,
    ...shopguardSw,
    ...shoppersSw,
    ...shoppingSw,
    ...skusSw,
    ...staffSw,
    ...stocktakesSw,
    ...tabsSw,
    ...taxesSw,
    ...transportSw,
    ...utilsSw,
    ...walletSw,
    ...wholesalersSw,
    ...wifiSw,
    ...common,
};

export default SW;
