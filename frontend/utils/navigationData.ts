// utils/navigationData.ts

import { C } from '@/utils/looks';
import { doesAny, type SaccoActivity } from '@/utils/saccoActivities';
import { TAXES_ACTIVE } from '@/utils/taxes';
import { t as tx } from '@/utils/i18n';

interface SidebarRoute {
    id: number;
    title: string;
    route: string;
    allowedRoles: string[];
    showInSidebar: boolean;

    /**
     * Lucide icon name. Resolved at render time against
     * LUCIDE_ICONS in SidebarNavigationList. Ignored if the
     * icon isn't in the map — falls back to initials.
     */
    icon?: string;

    /**
     * Hex accent used for the icon's tinted square. If omitted,
     * the sidebar derives a stable hue from the item id.
     */
    tint?: string;

    subRoutes?: SidebarRoute[];

    /**
     * Sections people may hide from their menu (Profile -> Menu sections, or the
     * section's own "Hide this menu" item). Saved on the account: Users.hidden_menus.
     */
    hideKey?: string;

    /**
     * Business types this entry is for (Users.entity_type). It shows only while signed in to
     * a business of one of these types: never in another type's business or in a platform
     * session (WAZIPOS / Default), whatever the roles (WaziPOS admins included).
     * Omitted: shown to every type (shared sections: Billing, Team, Jobs...).
     */
    entityTypes?: string[];

    /**
     * Saccos only: shown when the sacco does one of these (Savings, Matatu, Bodaboda; picked when
     * it is created, utils/saccoActivities). Saccos that haven't picked see everything.
     */
    saccoDoes?: SaccoActivity[];

    /** The entry's title in a business of that type, e.g. { Boutique: 'Boutique' }. */
    titleFor?: Record<string, string>;

    /**
     * Only the system super user (backend Users.is_superuser) sees and opens it, whatever
     * the roles (the Admin role and staff are not enough). SidebarNavigationList, routeAccess.
     */
    superuserOnly?: boolean;

    /**
     * Shown to people who belong to a sacco too, whatever their roles: a member, rider, vehicle
     * owner or crew, whichever business they are signed in to (utils/mySaccos). Its items keep
     * their own roles. The server decides what they see.
     */
    saccoPeopleToo?: boolean;

    /**
     * Only for people who may see the wallet of the business they are signed in to
     * (utils/businessWalletAccess).
     */
    businessWalletOnly?: boolean;
}

/**
 * Church management (register, groups, notices, programme, SMS, denominations) is switched
 * off inside WaziPOS (2026-11-29). Community now takes member payments to saccos (shares,
 * savings, welfare, subscription…) from WaziPOS wallets. The screens and the backend churches app are kept; set true to bring the menus back.
 */
export const CHURCH_MODULE_ENABLED = false;

/**
 * Charities (verified charities, donation campaigns, My giving, the charity console and the
 * admin Charities desk) are kept silent for now (2026-12-15): menus hidden and their screens
 * send people home. The screens and the backend charities app are kept; set true to bring them back.
 */
export const CHARITY_MODULE_ENABLED = false;

/** Menu sections a person can hide (key -> what it is called in Preferences). */
export const HIDEABLE_SECTIONS: { key: string; title: string; description: string }[] = CHURCH_MODULE_ENABLED
    ? [{ key: 'church', title: 'Church', description: 'Find a church, your church’s notices and programme, your family register.' }]
    : [];

/* Business types, for the per-type menu sections (entityTypes / titleFor). */
const RETAIL_SHOPS = ['GeneralRetailer', 'PharmaceuticalRetailer', 'AgrovetRetailer', 'Boutique', 'Grocery', 'Dispensary'];
const WHOLESALE_TYPES = ['GeneralWholesaler', 'PharmaceuticalWholesaler', 'AgrovetWholesaler'];
const DISTRIBUTOR_TYPES = ['GeneralDistributor', 'PharmaceuticalDistributor', 'AgrovetDistributor'];
const MANUFACTURER_TYPES = ['GeneralManufacturer', 'PharmaceuticalManufacturer', 'AgrovetManufacturer', 'Publisher'];
const BOOKING_TYPES = ['Salon', 'Barbershop', 'Garage', 'CarWash'];
/** What a retail shop's own section is called. */
const SHOP_NAMES: Record<string, string> = { GeneralRetailer: 'Shop', PharmaceuticalRetailer: 'Pharmacy', AgrovetRetailer: 'Agrovet', Boutique: 'Boutique', Grocery: 'Grocery', Dispensary: 'Dispensary' };
/** Business types with no screens of their own yet: a section with the tools every business has. */
const GENERAL_BUSINESS_NAMES: Record<string, string> = { TransportCompany: 'Transport', Insurance: 'Insurer', Park: 'Park', Parking: 'Parking', Realty: 'Realty', Telco: 'Telco' };
const GENERAL_BUSINESS_TYPES = Object.keys(GENERAL_BUSINESS_NAMES);
const GENERAL_BUSINESS_ADMINS = [...GENERAL_BUSINESS_TYPES.map((t) => `${t}SuperAdmin`), 'Admin'];
/* Saccos and transport companies: their own admins run the Transport console (backend
 * transport/access.py checks the same); crew (drivers, conductors, riders, vehicle owners)
 * hold no special role, so the crew desk is open to anyone signed in to such a business. */
const TRANSPORT_TYPES = ['Sacco', 'TransportCompany'];
const TRANSPORT_OPERATORS = ['SaccoSuperAdmin', 'TransportCompanySuperAdmin'];

/* Section tints — one hue per top-level entry, sub-routes inherit. */
const TINTS = {
    get blue() { return C.strong; },
    get violet() { return C.strong; },
    get sky() { return C.strong; },
    get amber() { return C.quiet; },
    get teal() { return C.strong; },
    get pink() { return C.strong; },
    get emerald() { return C.strong; },
    get indigo() { return C.strong; },
    get orange() { return C.quiet; },
    get red() { return C.danger; },
    get slate() { return C.quiet; },
} as const;

/* Jobs board: every signed-in user browses and applies; only a business's own admins post adverts for it. */
const BUSINESS_ADMINS_BILLED: string[] = ['GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin', 'GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin', 'GeneralDistributorSuperAdmin', 'PharmaceuticalDistributorSuperAdmin', 'AgrovetDistributorSuperAdmin', 'GeneralManufacturerSuperAdmin', 'PharmaceuticalManufacturerSuperAdmin', 'AgrovetManufacturerSuperAdmin', 'PublisherSuperAdmin', 'RestaurantSuperAdmin', 'HotelSuperAdmin', 'BarSuperAdmin', 'BarbershopSuperAdmin', 'SalonSuperAdmin', 'GarageSuperAdmin', 'CarWashSuperAdmin', 'DeliverySuperAdmin', 'CourierSuperAdmin', 'InternetServiceProviderSuperAdmin'];
/* Businesses on WaziPOS Tokens (Publishers are not billed: backend billing.pricing.BILLING_EXEMPT). */
const BILLED_ADMINS: string[] = BUSINESS_ADMINS_BILLED.filter((r) => r !== 'PublisherSuperAdmin');
/** 'Anyone' = every signed-in person, whatever their roles (staff, riders, shoppers…): see SidebarNavigationList / routeAccess. */
const JOB_SEEKERS: string[] = ['Anyone', 'Client', 'Admin', 'Agent', 'Onboarder'];
/* Churches: everyone signed in (Client / Admin are in every token); officials run their church. */
const CHURCH_EVERYONE: string[] = ['Client', 'Admin', 'Agent', 'Onboarder', 'ChurchSuperAdmin', 'ChurchOfficial'];
const CHURCH_ADMINS: string[] = ['ChurchSuperAdmin', 'ChurchOfficial'];
/* Hospitals and clinics: their owners / super admins (hospital staff roles can be added here). */
const HOSPITAL_STAFF: string[] = ['HospitalSuperAdmin', 'ClinicSuperAdmin', 'Admin'];
// Pharmacist / Pharmaceutical Technologist roles (entity type + cluster). create_role saves the
// cluster with .capitalize(), so both spellings of the technologist role are listed.
const rxRoles = (type: string): string[] => [`${type}Pharmacist`, `${type}PharmaceuticalTechnologist`, `${type}Pharmaceuticaltechnologist`];
const PHARMACY_RX_ROLES: string[] = rxRoles('PharmaceuticalRetailer');
const HOSPITAL_RX_ROLES: string[] = [...rxRoles('Hospital'), ...rxRoles('Clinic')];
/* Community: every signed-in user (member of any number of saccos); sacco owners and officers run theirs. */
const COMMUNITY_EVERYONE: string[] = ['Client', 'Admin', 'Agent', 'Onboarder', 'SaccoSuperAdmin', 'SaccoOfficial', 'CharitySuperAdmin', 'CharityOfficial'];
const CHARITY_RUNNERS: string[] = ['CharitySuperAdmin', 'CharityOfficial'];
/* Farms: admins run the console; FarmStaff (system role from the login token) record their work. */
const FARM_ADMINS: string[] = ['FarmSuperAdmin', 'Admin'];
const FARM_PEOPLE: string[] = ['FarmSuperAdmin', 'FarmStaff', 'Admin'];
/** Events organisers: their admins and desk staff (EventStaff is a system role from the login token). */
const EVENT_RUNNERS: string[] = ['EventOrganizerSuperAdmin', 'EventStaff'];
const SACCO_RUNNERS: string[] = ['SaccoSuperAdmin', 'SaccoOfficial'];
/* Denomination head office (overseer, admins, communications); WaziPOS admins can open any. */
const DENOMINATION_ADMINS: string[] = ['DenominationAdmin', 'RegionAdmin', 'Admin'];

/** Super admins of every business type except manufacturers, plus WaziPOS admins (Team → Add a person). */
const TEAM_ADMINS = ['Admin', 'BankSuperAdmin', 'BarSuperAdmin', 'BarbershopSuperAdmin', 'CharitySuperAdmin', 'ChurchSuperAdmin', 'ClinicSuperAdmin', 'CourierSuperAdmin', 'DeliverySuperAdmin', 'DispensarySuperAdmin', 'EventOrganizerSuperAdmin', 'FacilitatorSuperAdmin', 'FarmSuperAdmin', 'GeneralDistributorSuperAdmin', 'PharmaceuticalDistributorSuperAdmin', 'AgrovetDistributorSuperAdmin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin', 'GrocerySuperAdmin', 'HospitalSuperAdmin', 'HotelSuperAdmin', 'InternetServiceProviderSuperAdmin', 'InsuranceSuperAdmin', 'ParkSuperAdmin', 'ParkingSuperAdmin', 'PublisherSuperAdmin', 'RealtySuperAdmin', 'RestaurantSuperAdmin', 'SaccoSuperAdmin', 'SalonSuperAdmin', 'GarageSuperAdmin', 'CarWashSuperAdmin', 'TransportCompanySuperAdmin', 'TelcoSuperAdmin'];
/** Every business's own admins may post job adverts (manufacturers included; the server checks the role is for that business). */
// Broadcasts: the people who run a business (backend broadcasts.services.can_send = any
// *SuperAdmin of the business, its owner or administrator). Manufacturers included; not the
// WaziPOS "Admin" role (a platform session has no business to send from).
const BROADCASTERS: string[] = [...TEAM_ADMINS.filter((r) => r !== 'Admin'), 'GeneralManufacturerSuperAdmin', 'PharmaceuticalManufacturerSuperAdmin', 'AgrovetManufacturerSuperAdmin'];
const TEAM_SECTION: string[] = Array.from(new Set([...TEAM_ADMINS, ...BROADCASTERS]));
/** Tax details, invoices and returns (backend taxes app): every business's own admins, manufacturers and super agents included. */
const TAX_ADMINS: string[] = Array.from(new Set([...BROADCASTERS, 'SuperAgentSuperAdmin']));

const JOB_EMPLOYERS: string[] = Array.from(new Set([...BUSINESS_ADMINS_BILLED, ...TEAM_ADMINS.filter((r) => r !== 'Admin'), 'GeneralManufacturerSuperAdmin', 'PharmaceuticalManufacturerSuperAdmin', 'AgrovetManufacturerSuperAdmin']));


export const SIDEBAR_NAV_MANIFEST: SidebarRoute[] = [
    {
        id: 1,
        title: 'Dashboard',
        route: '/(tabs)',
        allowedRoles: ['Client', 'Admin'],
        showInSidebar: true,
        icon: 'LayoutDashboard',
        get tint() { return TINTS.blue; },
    },
    {
        id: 15,
        title: 'Shopping',
        route: '/shopFront?tab=shopFront',
        // Every signed-in user shops and eats.
        allowedRoles: ['Client', 'Admin', 'GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin', 'RestaurantSuperAdmin', 'HotelSuperAdmin', 'BarSuperAdmin', 'BarbershopSuperAdmin', 'SalonSuperAdmin', 'GarageSuperAdmin', 'CarWashSuperAdmin', 'DeliverySuperAdmin', 'CourierSuperAdmin', 'InternetServiceProviderSuperAdmin'],
        showInSidebar: true,
        icon: 'ShoppingCart',
        get tint() { return TINTS.violet; },
        subRoutes: [
            {
                // Shops and pharmacies near you, by distance.
                id: 6,
                title: 'Adjacent Stores',
                route: '/shopFront?tab=shopFront',
                allowedRoles: ['Client', 'Admin', 'GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin', 'RestaurantSuperAdmin', 'HotelSuperAdmin', 'BarSuperAdmin', 'BarbershopSuperAdmin', 'SalonSuperAdmin', 'GarageSuperAdmin', 'CarWashSuperAdmin', 'DeliverySuperAdmin', 'CourierSuperAdmin', 'InternetServiceProviderSuperAdmin'],
                showInSidebar: true,
                icon: 'Store',
                get tint() { return TINTS.violet; },
            },
            {
                // Restaurants near you: order in, pick up or book a table.
                id: 7,
                title: 'Adjacent Restaurants',
                route: '/(tabs)/restaurants',
                allowedRoles: ['Client', 'Admin', 'GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin', 'RestaurantSuperAdmin', 'HotelSuperAdmin', 'BarSuperAdmin', 'BarbershopSuperAdmin', 'SalonSuperAdmin', 'GarageSuperAdmin', 'CarWashSuperAdmin', 'DeliverySuperAdmin', 'CourierSuperAdmin', 'InternetServiceProviderSuperAdmin'],
                showInSidebar: true,
                icon: 'UtensilsCrossed',
                get tint() { return TINTS.violet; },
            },
            {
                // Hotels near you: book a room, order from the hotel kitchen, My stays.
                // Off the bottom tab bar, so this is its menu entry.
                id: 71,
                title: 'Adjacent Hotels',
                route: '/(tabs)/hotels',
                allowedRoles: ['Client', 'Admin', 'GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin', 'RestaurantSuperAdmin', 'HotelSuperAdmin', 'BarSuperAdmin', 'BarbershopSuperAdmin', 'SalonSuperAdmin', 'GarageSuperAdmin', 'CarWashSuperAdmin', 'DeliverySuperAdmin', 'CourierSuperAdmin', 'InternetServiceProviderSuperAdmin'],
                showInSidebar: true,
                icon: 'BedDouble',
                get tint() { return TINTS.violet; },
            },
            {
                // Barbershops and salons near you: book a free slot, move it, pay once.
                id: 9,
                title: 'Barbers & Salons',
                route: '/salons?kind=BEAUTY',
                allowedRoles: ['Client', 'Admin', 'GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin', 'RestaurantSuperAdmin', 'HotelSuperAdmin', 'BarSuperAdmin', 'BarbershopSuperAdmin', 'SalonSuperAdmin', 'GarageSuperAdmin', 'CarWashSuperAdmin', 'DeliverySuperAdmin', 'CourierSuperAdmin', 'InternetServiceProviderSuperAdmin'],
                showInSidebar: true,
                icon: 'Scissors',
                get tint() { return TINTS.violet; },
            },
            {
                // Garages and car washes near you: same booking flow, plus the vehicle.
                id: 99,
                title: 'Garages & Car Wash',
                route: '/salons?kind=MOTOR',
                allowedRoles: ['Client', 'Admin', 'GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin', 'RestaurantSuperAdmin', 'HotelSuperAdmin', 'BarSuperAdmin', 'BarbershopSuperAdmin', 'SalonSuperAdmin', 'GarageSuperAdmin', 'CarWashSuperAdmin', 'DeliverySuperAdmin', 'CourierSuperAdmin', 'InternetServiceProviderSuperAdmin'],
                showInSidebar: true,
                icon: 'Car',
                get tint() { return TINTS.violet; },
            },
            {
                id: 10,
                title: 'My Appointments',
                route: '/myAppointments',
                allowedRoles: ['Client', 'Admin', 'GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin', 'RestaurantSuperAdmin', 'HotelSuperAdmin', 'BarSuperAdmin', 'BarbershopSuperAdmin', 'SalonSuperAdmin', 'GarageSuperAdmin', 'CarWashSuperAdmin', 'DeliverySuperAdmin', 'CourierSuperAdmin', 'InternetServiceProviderSuperAdmin'],
                showInSidebar: true,
                icon: 'CalendarCheck',
                get tint() { return TINTS.violet; },
            },
            {
                id: 1,
                title: 'Orders',
                route: '/myOrders',
                allowedRoles: ['Client', 'Admin', 'GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin', 'RestaurantSuperAdmin', 'HotelSuperAdmin', 'BarSuperAdmin', 'BarbershopSuperAdmin', 'SalonSuperAdmin', 'GarageSuperAdmin', 'CarWashSuperAdmin', 'DeliverySuperAdmin', 'CourierSuperAdmin', 'InternetServiceProviderSuperAdmin'],
                showInSidebar: true,
                icon: 'ShoppingBag',
                get tint() { return TINTS.violet; },
            },
            {
                id: 2,
                title: 'Prescriptions',
                route: '/userPrescriptions',
                // ADDED PharmaceuticalRetailerSuperAdmin and GeneralRetailerSuperAdmin
                allowedRoles: ['Client', 'Admin', 'GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin', 'RestaurantSuperAdmin', 'HotelSuperAdmin', 'BarSuperAdmin', 'BarbershopSuperAdmin', 'SalonSuperAdmin', 'GarageSuperAdmin', 'CarWashSuperAdmin', 'DeliverySuperAdmin', 'CourierSuperAdmin', 'InternetServiceProviderSuperAdmin'],
                showInSidebar: true,
                icon: 'ClipboardPlus',
                get tint() { return TINTS.violet; },
            },
            {
                // Dosing schedule of medicines bought on prescriptions: confirm
                // each dose, see when a partly-bought medicine runs out.
                id: 5,
                title: 'My Medicines',
                route: '/medications',
                allowedRoles: ['Client', 'Admin', 'GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin', 'RestaurantSuperAdmin', 'HotelSuperAdmin', 'BarSuperAdmin', 'BarbershopSuperAdmin', 'SalonSuperAdmin', 'GarageSuperAdmin', 'CarWashSuperAdmin', 'DeliverySuperAdmin', 'CourierSuperAdmin', 'InternetServiceProviderSuperAdmin'],
                showInSidebar: true,
                icon: 'Pill',
                get tint() { return TINTS.violet; },
            },
            {
                // Hail a bodaboda: rider found nearby, followed live, paid on arrival (components/rides).
                id: 801,
                title: 'Hail a boda',
                route: '/hailBoda',
                allowedRoles: ['Anyone'],
                showInSidebar: true,
                icon: 'Bike',
                get tint() { return TINTS.violet; },
            },
            {
                // Ask pickup and lorry owners nearby for prices: moves, goods, sand, stones (components/haulage/HireLorry).
                id: 807,
                title: 'Hire a pickup or lorry',
                route: '/hireLorry',
                allowedRoles: ['Anyone'],
                showInSidebar: true,
                icon: 'Truck',
                get tint() { return TINTS.violet; },
            },
            {
                // Anyone with a pickup or lorry registers to be hired (components/haulage).
                id: 805,
                title: 'Hire out my vehicle',
                route: '/haulage',
                allowedRoles: ['Anyone'],
                showInSidebar: true,
                icon: 'Truck',
                get tint() { return TINTS.violet; },
            },
            {
                // Anyone with a matatu registers it, on their own or under a sacco; its crew find it here too.
                id: 806,
                title: 'My matatus',
                route: '/myMatatu',
                allowedRoles: ['Anyone'],
                showInSidebar: true,
                icon: 'Bus',
                get tint() { return TINTS.violet; },
            },
            {
                // Matatu / boda / tuktuk fares: wallet PIN or M-Pesa prompt, straight to the vehicle's wallet.
                id: 8,
                title: 'Pay Fare',
                route: '/payFare',
                allowedRoles: ['Client', 'Admin', 'GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin', 'RestaurantSuperAdmin', 'HotelSuperAdmin', 'BarSuperAdmin', 'BarbershopSuperAdmin', 'SalonSuperAdmin', 'GarageSuperAdmin', 'CarWashSuperAdmin', 'DeliverySuperAdmin', 'CourierSuperAdmin', 'InternetServiceProviderSuperAdmin'],
                showInSidebar: true,
                icon: 'Bus',
                get tint() { return TINTS.violet; },
            },
            // MOVED 2026-12-31 (wallets have their own menu entries, ids 143 and 144): earlier code, kept for reference
            //             {
            //                 id: 3,
            //                 title: 'My Wallet',
            //                 route: '/myWallet',
            //                 allowedRoles: ['Client', 'Admin', 'GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin', 'RestaurantSuperAdmin', 'HotelSuperAdmin', 'BarSuperAdmin', 'BarbershopSuperAdmin', 'SalonSuperAdmin', 'GarageSuperAdmin', 'CarWashSuperAdmin', 'DeliverySuperAdmin', 'CourierSuperAdmin', 'InternetServiceProviderSuperAdmin'],
            //                 showInSidebar: true,
            //                 icon: 'Wallet',
            //                 get tint() { return TINTS.violet; },
            //             },
            // END MOVED
            {
                id: 4,
                title: 'My Plans',
                // Shopping plans (wishlists) on this phone: real prices, budgets, pay when ready.
                route: '/plans',
                allowedRoles: ['Client', 'Admin', 'GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin', 'RestaurantSuperAdmin', 'HotelSuperAdmin', 'BarSuperAdmin', 'BarbershopSuperAdmin', 'SalonSuperAdmin', 'GarageSuperAdmin', 'CarWashSuperAdmin', 'DeliverySuperAdmin', 'CourierSuperAdmin', 'InternetServiceProviderSuperAdmin'],
                showInSidebar: true,
                icon: 'CalendarDays',
                get tint() { return TINTS.violet; },
            },
        ],
    },
    {
        id: 24,
        title: 'Jobs',
        route: '/jobs',
        allowedRoles: JOB_SEEKERS,
        showInSidebar: true,
        icon: 'Briefcase',
        get tint() { return TINTS.indigo; },
        subRoutes: [
            { id: 1, title: 'Job board', route: '/jobs', allowedRoles: JOB_SEEKERS, showInSidebar: true, icon: 'Search', get tint() { return TINTS.indigo; } },
            { id: 2, title: 'My applications', route: '/jobs?tab=applications', allowedRoles: JOB_SEEKERS, showInSidebar: true, icon: 'FileCheck', get tint() { return TINTS.indigo; } },
            { id: 3, title: 'Saved jobs', route: '/jobs?tab=saved', allowedRoles: JOB_SEEKERS, showInSidebar: true, icon: 'Bookmark', get tint() { return TINTS.indigo; } },
            { id: 5, title: 'My CV', route: '/myCv', allowedRoles: JOB_SEEKERS, showInSidebar: true, icon: 'FileText', get tint() { return TINTS.indigo; } },
            { id: 4, title: 'Post & hire', route: '/jobAdverts', allowedRoles: JOB_EMPLOYERS, showInSidebar: true, icon: 'Megaphone', get tint() { return TINTS.indigo; } },
        ],
    },
    {
        // Hospitals and clinics (backend hospitals app): reception, departmental queues,
        // lab / radiology / physiotherapy, pharmacy, wards and visitors.
        id: 33,
        title: 'Hospital',
        entityTypes: ['Hospital', 'Clinic'],
        titleFor: { Clinic: 'Clinic' },
        route: '/hospital',
        allowedRoles: [...HOSPITAL_STAFF, ...HOSPITAL_RX_ROLES],
        showInSidebar: true,
        icon: 'Activity',
        get tint() { return TINTS.red; },
        subRoutes: [
            { id: 1, title: 'Reception', route: '/hospital?tab=reception', allowedRoles: HOSPITAL_STAFF, showInSidebar: true, icon: 'Users', get tint() { return TINTS.red; } },
            { id: 2, title: 'Queues', route: '/hospital?tab=queue', allowedRoles: HOSPITAL_STAFF, showInSidebar: true, icon: 'ListOrdered', get tint() { return TINTS.red; } },
            { id: 3, title: 'Lab & imaging', route: '/hospital?tab=orders', allowedRoles: HOSPITAL_STAFF, showInSidebar: true, icon: 'Activity', get tint() { return TINTS.red; } },
            { id: 4, title: 'Pharmacy', route: '/hospital?tab=pharmacy', allowedRoles: [...HOSPITAL_STAFF, ...HOSPITAL_RX_ROLES], showInSidebar: true, icon: 'Pill', get tint() { return TINTS.red; } },
            { id: 5, title: 'Wards', route: '/hospital?tab=wards', allowedRoles: HOSPITAL_STAFF, showInSidebar: true, icon: 'BedDouble', get tint() { return TINTS.red; } },
            { id: 6, title: 'Visitors', route: '/hospital?tab=visitors', allowedRoles: HOSPITAL_STAFF, showInSidebar: true, icon: 'UserCircle', get tint() { return TINTS.red; } },
        ],
    },
    {
        // Farms (components/farm, backend farms app): poultry, dairy, crops, inputs from agrovets,
        // produce on the market, projects with profit and loss, the year-end balance sheet.
        // Selling reuses the shop screens (point of sale, orders, fulfilment).
        id: 122,
        title: 'Farm',
        entityTypes: ['Farm'],
        route: '/farm',
        allowedRoles: FARM_PEOPLE,
        showInSidebar: true,
        icon: 'Sprout',
        get tint() { return TINTS.emerald; },
        subRoutes: [
            { id: 1, title: 'Today', route: '/farm?tab=today', allowedRoles: FARM_ADMINS, showInSidebar: true, icon: 'LayoutDashboard', get tint() { return TINTS.emerald; } },
            { id: 2, title: 'Projects (profit)', route: '/farm?tab=projects', allowedRoles: FARM_ADMINS, showInSidebar: true, icon: 'LineChart', get tint() { return TINTS.emerald; } },
            { id: 3, title: 'Poultry', route: '/farm?tab=poultry', allowedRoles: FARM_ADMINS, showInSidebar: true, icon: 'Egg', get tint() { return TINTS.emerald; } },
            { id: 4, title: 'Dairy', route: '/farm?tab=dairy', allowedRoles: FARM_ADMINS, showInSidebar: true, icon: 'Milk', get tint() { return TINTS.emerald; } },
            { id: 5, title: 'Crops', route: '/farm?tab=crops', allowedRoles: FARM_ADMINS, showInSidebar: true, icon: 'Sprout', get tint() { return TINTS.emerald; } },
            { id: 6, title: 'Store & agrovets', route: '/farm?tab=store', allowedRoles: FARM_ADMINS, showInSidebar: true, icon: 'Tractor', get tint() { return TINTS.emerald; } },
            { id: 7, title: 'Produce & sales', route: '/farm?tab=produce', allowedRoles: FARM_ADMINS, showInSidebar: true, icon: 'ShoppingBasket', get tint() { return TINTS.emerald; } },
            { id: 8, title: 'Tasks & plots', route: '/farm?tab=tasks', allowedRoles: FARM_ADMINS, showInSidebar: true, icon: 'ClipboardList', get tint() { return TINTS.emerald; } },
            { id: 15, title: 'Monthly customers', route: '/farm?tab=customers', allowedRoles: FARM_ADMINS, showInSidebar: true, icon: 'Users', get tint() { return TINTS.emerald; } },
            { id: 9, title: 'Money & books', route: '/farm?tab=books', allowedRoles: FARM_ADMINS, showInSidebar: true, icon: 'Banknote', get tint() { return TINTS.emerald; } },
            { id: 10, title: 'Sell at the gate', route: '/newCustomerOrder?tab=newCustomerOrder', allowedRoles: FARM_ADMINS, showInSidebar: true, icon: 'ShoppingCart', get tint() { return TINTS.emerald; } },
            { id: 11, title: 'Buyers’ orders', route: '/customerOrders?tab=customerOrders', allowedRoles: FARM_ADMINS, showInSidebar: true, icon: 'Receipt', get tint() { return TINTS.emerald; } },
            // Farm staff sell at the gate only while clocked in (backend shopguard must_be_on_shift).
            { id: 97, title: 'My shift', route: '/myShift?tab=myShift', allowedRoles: FARM_ADMINS, showInSidebar: true, icon: 'CalendarDays', get tint() { return TINTS.emerald; } },
            { id: 12, title: 'My farm work', route: '/myFarmWork', allowedRoles: FARM_PEOPLE, showInSidebar: true, icon: 'UserCircle', get tint() { return TINTS.emerald; } },
            { id: 13, title: 'Add a person', route: '/addStaff', allowedRoles: ['FarmSuperAdmin'], showInSidebar: true, icon: 'UserPlus', get tint() { return TINTS.emerald; } },
            { id: 14, title: 'Post & hire', route: '/jobAdverts', allowedRoles: ['FarmSuperAdmin'], showInSidebar: true, icon: 'Megaphone', get tint() { return TINTS.emerald; } },
        ],
    },
    {
        // Events organisers: events, participants (Excel / CSV import), QR check-in / check-out
        // and stipends from the business wallet (backend events app).
        id: 120,
        title: 'Events',
        route: '/events',
        allowedRoles: EVENT_RUNNERS,
        showInSidebar: true,
        icon: 'CalendarDays',
        get tint() { return TINTS.indigo; },
        subRoutes: [
            { id: 1, title: 'My events', route: '/events', allowedRoles: EVENT_RUNNERS, showInSidebar: true, icon: 'CalendarDays', get tint() { return TINTS.indigo; } },
            { id: 2, title: 'Check-in desk', route: '/checkIn', allowedRoles: ['EventStaff'], showInSidebar: true, icon: 'CalendarCheck', get tint() { return TINTS.indigo; } },
        ],
    },
    {
        // The person's own money, whichever business they are signed in to (components/wallet/MyWallet).
        id: 143,
        title: 'My Wallet',
        route: '/myWallet',
        allowedRoles: ['Anyone'],
        showInSidebar: true,
        icon: 'Wallet',
        get tint() { return TINTS.violet; },
    },
    {
        // The money of the business they are signed in to: balance, payouts, payout accounts and
        // approvals (components/wallet/BusinessWallet). The screen and the server check who may see it.
        id: 144,
        title: 'Business wallet',
        route: '/businessWallet',
        allowedRoles: ['Anyone'],
        showInSidebar: true,
        icon: 'Landmark',
        get tint() { return TINTS.teal; },
        businessWalletOnly: true,
    },
    {
        // Saccos, all in one place: your own page at each sacco (bills, savings, statement, vehicles;
        // backend saccos/member_home.py), finding one to join, and running one.
        // Riders, vehicle owners and crew of a sacco see it too, whichever business they are signed in to.
        id: 32,
        title: 'Saccos',
        titleFor: { Sacco: 'Sacco', Charity: 'Charity' },
        route: '/community',
        allowedRoles: COMMUNITY_EVERYONE,
        showInSidebar: true,
        icon: 'HeartHandshake',
        get tint() { return TINTS.emerald; },
        saccoPeopleToo: true,
        subRoutes: [
            { id: 1, title: 'My saccos', route: '/mySacco', allowedRoles: ['Anyone'], showInSidebar: true, icon: 'UsersRound', get tint() { return TINTS.emerald; } },
            { id: 2, title: 'Find a sacco', route: '/community?tab=find', allowedRoles: COMMUNITY_EVERYONE, showInSidebar: true, icon: 'Search', get tint() { return TINTS.emerald; } },
            // Charities: verified charities and their donation campaigns; give from your wallet or M-Pesa.
            { id: 5, title: 'Charities', route: '/community?tab=charities', allowedRoles: COMMUNITY_EVERYONE, showInSidebar: CHARITY_MODULE_ENABLED, icon: 'HeartHandshake', get tint() { return TINTS.emerald; } },
            { id: 6, title: 'My giving', route: '/community?tab=giving', allowedRoles: COMMUNITY_EVERYONE, showInSidebar: CHARITY_MODULE_ENABLED, icon: 'Wallet', get tint() { return TINTS.emerald; } },
            { id: 7, title: 'Charity console', route: '/charityConsole', allowedRoles: CHARITY_RUNNERS, showInSidebar: CHARITY_MODULE_ENABLED, icon: 'Landmark', get tint() { return TINTS.emerald; } },
            { id: 3, title: 'Sacco console', route: '/saccoConsole', allowedRoles: SACCO_RUNNERS, showInSidebar: true, icon: 'Landmark', get tint() { return TINTS.emerald; } },
            // The sacco's own payout account (members pay into it); owners, for the sacco they are signed in to.
            { id: 4, title: 'Sacco payout account', route: '/payoutAccounts?tab=payoutAccounts', allowedRoles: ['SaccoSuperAdmin'], showInSidebar: true, icon: 'Wallet', get tint() { return TINTS.emerald; } },
        ],
    },
    {
        // Open to everyone, like Shopping; anyone can hide it (hideKey). Backend churches app.
        id: 28,
        title: 'Church',
        route: '/churches',
        allowedRoles: CHURCH_EVERYONE,
        showInSidebar: CHURCH_MODULE_ENABLED,
        icon: 'Church',
        get tint() { return TINTS.teal; },
        hideKey: 'church',
        subRoutes: [
            { id: 1, title: 'My church', route: '/churches', allowedRoles: CHURCH_EVERYONE, showInSidebar: true, icon: 'Church', get tint() { return TINTS.teal; } },
            { id: 2, title: 'Find a church', route: '/churchFind', allowedRoles: CHURCH_EVERYONE, showInSidebar: true, icon: 'MapPin', get tint() { return TINTS.teal; } },
            { id: 3, title: 'My family', route: '/churchFamily', allowedRoles: CHURCH_EVERYONE, showInSidebar: true, icon: 'HouseHeart', get tint() { return TINTS.teal; } },
            { id: 4, title: 'Hide this menu', route: '/churches?hide=1', allowedRoles: CHURCH_EVERYONE, showInSidebar: true, icon: 'EyeOff', get tint() { return TINTS.teal; } },
        ],
    },
    {
        // People who help run a church: its owner / super admin, and officials it appointed
        // (pastor, secretary, treasurer, welfare, group leaders). What each may do is checked by the backend.
        id: 29,
        title: 'Church admin',
        route: '/churchDashboard',
        allowedRoles: CHURCH_ADMINS,
        showInSidebar: CHURCH_MODULE_ENABLED,
        icon: 'HeartHandshake',
        get tint() { return TINTS.teal; },
        subRoutes: [
            { id: 1, title: 'Dashboard', route: '/churchDashboard', allowedRoles: CHURCH_ADMINS, showInSidebar: true, icon: 'LayoutDashboard', get tint() { return TINTS.teal; } },
            { id: 2, title: 'Families', route: '/churchFamilies', allowedRoles: CHURCH_ADMINS, showInSidebar: true, icon: 'HouseHeart', get tint() { return TINTS.teal; } },
            { id: 3, title: 'Members', route: '/churchMembers', allowedRoles: CHURCH_ADMINS, showInSidebar: true, icon: 'Users', get tint() { return TINTS.teal; } },
            { id: 4, title: 'Groups', route: '/churchGroups', allowedRoles: CHURCH_ADMINS, showInSidebar: true, icon: 'UsersRound', get tint() { return TINTS.teal; } },
            { id: 5, title: 'Send SMS', route: '/churchMessages', allowedRoles: CHURCH_ADMINS, showInSidebar: true, icon: 'MessageSquare', get tint() { return TINTS.teal; } },
            { id: 6, title: 'Announcements', route: '/churchAnnouncements', allowedRoles: CHURCH_ADMINS, showInSidebar: true, icon: 'Megaphone', get tint() { return TINTS.teal; } },
            { id: 7, title: 'Programme & events', route: '/churchSchedule', allowedRoles: CHURCH_ADMINS, showInSidebar: true, icon: 'CalendarDays', get tint() { return TINTS.teal; } },
            { id: 8, title: 'Officials & settings', route: '/churchOfficials', allowedRoles: CHURCH_ADMINS, showInSidebar: true, icon: 'UserCog', get tint() { return TINTS.teal; } },
        ],
    },
    {
        // A denomination's head office (e.g. Free Pentecostal Fellowship in Kenya) and its region
        // admins (scoped to their region): regions, parishes, join requests, parish officials,
        // notices / events. Roles flow down: WaziPOS -> denomination -> region -> parish -> group.
        id: 30,
        title: 'Denomination',
        route: '/denomination',
        allowedRoles: DENOMINATION_ADMINS,
        showInSidebar: CHURCH_MODULE_ENABLED,
        icon: 'Landmark',
        get tint() { return TINTS.teal; },
        subRoutes: [
            { id: 1, title: 'Overview', route: '/denomination', allowedRoles: DENOMINATION_ADMINS, showInSidebar: true, icon: 'LayoutDashboard', get tint() { return TINTS.teal; } },
            { id: 5, title: 'Regions', route: '/denominationRegions', allowedRoles: DENOMINATION_ADMINS, showInSidebar: true, icon: 'Map', get tint() { return TINTS.teal; } },
            { id: 2, title: 'Parishes', route: '/denominationParishes', allowedRoles: DENOMINATION_ADMINS, showInSidebar: true, icon: 'Church', get tint() { return TINTS.teal; } },
            { id: 3, title: 'Notices & events', route: '/denominationNotices', allowedRoles: DENOMINATION_ADMINS, showInSidebar: true, icon: 'Megaphone', get tint() { return TINTS.teal; } },
            { id: 4, title: 'Head office', route: '/denominationAdmins', allowedRoles: ['DenominationAdmin', 'Admin'], showInSidebar: true, icon: 'UserCog', get tint() { return TINTS.teal; } },
        ],
    },
    {
        id: 25,
        title: 'Insurance',
        route: '/insurance',
        // Every signed-in user sees the cover meant for them; the claims desk is for platform admins.
        allowedRoles: JOB_SEEKERS,
        showInSidebar: true,
        icon: 'ShieldCheck',
        get tint() { return TINTS.emerald; },
        subRoutes: [
            { id: 1, title: 'Cover for you', route: '/insurance', allowedRoles: JOB_SEEKERS, showInSidebar: true, icon: 'ShieldCheck', get tint() { return TINTS.emerald; } },
            { id: 2, title: 'My policies', route: '/insurance?tab=policies', allowedRoles: JOB_SEEKERS, showInSidebar: true, icon: 'FileCheck', get tint() { return TINTS.emerald; } },
            { id: 3, title: 'Claims', route: '/insurance?tab=claims', allowedRoles: JOB_SEEKERS, showInSidebar: true, icon: 'FileText', get tint() { return TINTS.emerald; } },
            { id: 4, title: 'Claims desk', route: '/insurance?tab=desk', allowedRoles: ['Admin'], showInSidebar: true, icon: 'ClipboardCheck', get tint() { return TINTS.emerald; } },
        ],
    },
    // SHELVED 2026-12-30: original code, kept to restore
    // {
    //     id: 26,
    //     title: 'Credit',
    //     titleFor: { Bank: 'Bank', Facilitator: 'Lending' },
    //     route: '/credit',
    //     // Lipa Baadaye: everyone sees their loans; Bank / Facilitator admins lend; WaziPOS admins approve lenders.
    //     allowedRoles: [...JOB_SEEKERS, 'BankSuperAdmin', 'FacilitatorSuperAdmin'],
    //     showInSidebar: true,
    //     icon: 'HandCoins',
    //     get tint() { return TINTS.violet; },
    //     subRoutes: [
    //         { id: 1, title: 'My loans', route: '/credit', allowedRoles: [...JOB_SEEKERS, 'BankSuperAdmin', 'FacilitatorSuperAdmin'], showInSidebar: true, icon: 'Wallet', get tint() { return TINTS.violet; } },
    //         { id: 2, title: 'Lending', route: '/credit?tab=lending', allowedRoles: ['BankSuperAdmin', 'FacilitatorSuperAdmin'], showInSidebar: true, icon: 'Building2', get tint() { return TINTS.violet; } },
    //         { id: 3, title: 'Lenders desk', route: '/credit?tab=desk', allowedRoles: ['Admin'], showInSidebar: true, icon: 'ShieldCheck', get tint() { return TINTS.violet; } },
    //     ],
    // },
    // END SHELVED
    {
        id: 27,
        title: 'Billing',
        route: '/billing',
        // WaziPOS Tokens: every business's staff see the balance; its admins top up. WaziPOS admins see all wallets.
        allowedRoles: ['Admin', ...BILLED_ADMINS, 'BankSuperAdmin', 'FacilitatorSuperAdmin'],
        showInSidebar: true,
        icon: 'Coins',
        get tint() { return TINTS.amber; },
        subRoutes: [
            { id: 1, title: 'Tokens & usage', route: '/billing', allowedRoles: ['Admin', ...BILLED_ADMINS, 'BankSuperAdmin', 'FacilitatorSuperAdmin'], showInSidebar: true, icon: 'Coins', get tint() { return TINTS.amber; } },
            { id: 2, title: 'History', route: '/billing?tab=history', allowedRoles: ['Admin', ...BILLED_ADMINS, 'BankSuperAdmin', 'FacilitatorSuperAdmin'], showInSidebar: true, icon: 'History', get tint() { return TINTS.amber; } },
            { id: 3, title: 'All wallets', route: '/billing?tab=wallets', allowedRoles: ['Admin'], showInSidebar: true, icon: 'Wallet', get tint() { return TINTS.amber; } },
            { id: 4, title: 'Token payments', route: '/billing?tab=payments', allowedRoles: ['Admin'], showInSidebar: true, icon: 'ReceiptText', get tint() { return TINTS.amber; } },
        ],
    },
    {
        id: 2,
        title: 'Admin Panel',
        route: '/routes',
        // Each item below still has its own allowedRoles; this only lets the
        // group show for these roles.
        allowedRoles: ['Admin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin', 'GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin', 'CourierSuperAdmin', 'DeliverySuperAdmin'],
        showInSidebar: true,
        icon: 'ShieldCheck',
        get tint() { return TINTS.violet; },
        subRoutes: [
            {
                id: 30,
                title: 'Sign-ups & approvals',
                route: '/signups?tab=approvals',
                allowedRoles: ['Admin'],
                showInSidebar: true,
                icon: 'UserPlus',
                get tint() { return TINTS.violet; },
            },
            {
                // Offline fare payments (paybill, cash) and the vehicle each maps to (transport).
                id: 33,
                title: 'Offline payments',
                route: '/offlinePayments',
                allowedRoles: ['Admin'],
                showInSidebar: true,
                icon: 'ReceiptText',
                get tint() { return TINTS.violet; },
            },
            {
                // Verify charities before donors can find them (charities app).
                id: 32,
                title: 'Charities desk',
                route: '/charityDesk',
                allowedRoles: ['Admin'],
                showInSidebar: CHARITY_MODULE_ENABLED,
                icon: 'HeartHandshake',
                get tint() { return TINTS.violet; },
            },
            {
                // Church denominations / fellowships above parishes (churches app).
                id: 31,
                title: 'Denominations',
                route: '/denominationsDesk',
                allowedRoles: ['Admin'],
                showInSidebar: CHURCH_MODULE_ENABLED,
                icon: 'Landmark',
                get tint() { return TINTS.violet; },
            },
            {
                id: 1,
                title: 'Cadres',
                route: '/cadres?tab=cadres',
                allowedRoles: ['Admin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin', 'GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin'],
                showInSidebar: true,
                icon: 'ReceiptText',
                get tint() { return TINTS.violet; },
            },
            {
                id: 2,
                title: 'Clusters',
                route: '/clusters?tab=clusters',
                allowedRoles: ['Admin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin', 'GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin'],
                showInSidebar: true,
                icon: 'ReceiptText',
                get tint() { return TINTS.violet; },
            },
            {
                id: 3,
                title: 'Departments',
                route: '/departments?tab=departments',
                allowedRoles: ['Admin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin', 'GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin'],
                showInSidebar: true,
                icon: 'ReceiptText',
                get tint() { return TINTS.violet; },
            },
            {
                id: 4,
                title: 'Designations',
                route: '/designations?tab=designations',
                allowedRoles: ['Admin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin', 'GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin'],
                showInSidebar: true,
                icon: 'ReceiptText',
                get tint() { return TINTS.violet; },
            },
            {
                id: 5,
                title: 'Drug Categories',
                route: '/drugCategories?tab=drugCategories',
                allowedRoles: ['Admin'],
                showInSidebar: true,
                icon: 'FolderTree',
                get tint() { return TINTS.violet; },
            },
            {
                id: 6,
                title: 'Drug Classes',
                route: '/drugClasses?tab=drugClasses',
                allowedRoles: ['Admin'],
                showInSidebar: true,
                icon: 'Layers',
                get tint() { return TINTS.violet; },
            },
            {
                id: 7,
                title: 'Drug Sub Classes',
                route: '/drugSubClasses?tab=drugSubClasses',
                allowedRoles: ['Admin'],
                showInSidebar: true,
                icon: 'Layers2',
                get tint() { return TINTS.violet; },
            },
            {
                id: 8,
                title: 'Employees',
                route: '/employees?tab=employees',
                allowedRoles: ['Admin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin', 'GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin'],
                showInSidebar: true,
                icon: 'ReceiptText',
                get tint() { return TINTS.violet; },
            },
            {
                id: 9,
                title: 'Entities',
                route: '/entities?tab=entities',
                allowedRoles: ['Admin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin', 'GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin'],
                showInSidebar: true,
                icon: 'ReceiptText',
                get tint() { return TINTS.violet; },
            },
            {
                id: 10,
                title: 'Formulations',
                route: '/formulations?tab=formulations',
                allowedRoles: ['Admin'],
                showInSidebar: true,
                icon: 'FlaskConical',
                get tint() { return TINTS.violet; },
            },
            {
                id: 11,
                title: 'Frequencies',
                route: '/frequencies?tab=frequencies',
                allowedRoles: ['Admin'],
                showInSidebar: true,
                icon: 'Clock',
                get tint() { return TINTS.violet; },
            },
            {
                id: 12,
                title: 'Generic Drugs',
                route: '/generics?tab=generics',
                allowedRoles: ['Admin'],
                showInSidebar: true,
                icon: 'Pill',
                get tint() { return TINTS.violet; },
            },
            {
                id: 13,
                title: 'Preparations',
                route: '/preparations?tab=preparations',
                allowedRoles: ['Admin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin'],
                showInSidebar: true,
                icon: 'TestTube',
                get tint() { return TINTS.violet; },
            },
            {
                // All users' prescriptions (platform admins only — the
                // backend endpoint is IsAdminUser). Lives at /adminPrescriptions
                // so it doesn't collide with the shopper's /userPrescriptions.
                id: 19,
                title: 'Prescriptions',
                route: '/adminPrescriptions?tab=adminPrescriptions',
                allowedRoles: ['Admin'],
                showInSidebar: true,
                icon: 'ClipboardList',
                get tint() { return TINTS.violet; },
            },
            {
                id: 14,
                title: 'Products',
                route: '/products?tab=products',
                allowedRoles: ['Admin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin'],
                showInSidebar: true,
                icon: 'Package',
                get tint() { return TINTS.violet; },
            },
            {
                id: 15,
                title: 'Roles',
                route: '/roles?tab=roles',
                allowedRoles: ['Admin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin', 'GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin'],
                showInSidebar: true,
                icon: 'ReceiptText',
                get tint() { return TINTS.violet; },
            },
            {
                id: 16,
                title: 'Routes',
                route: '/routes?tab=index',
                allowedRoles: ['Admin', 'GeneralWholesalerSuperAdmin'],
                showInSidebar: true,
                icon: 'Route',
                get tint() { return TINTS.violet; },
            },
            {
                // Where an entity is paid out to. Platform admins manage every
                // entity's accounts; entity super admins only their own (the
                // backend scopes it: payments/utils/admin_payout_accounts.py).
                id: 20,
                title: 'Payout accounts',
                route: '/payoutAccounts?tab=payoutAccounts',
                allowedRoles: ['Admin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin', 'GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin', 'CourierSuperAdmin', 'DeliverySuperAdmin'],
                showInSidebar: true,
                icon: 'Wallet',
                get tint() { return TINTS.violet; },
            },
            {
                // Delivery earnings owed (finished shipment legs); platform admins only.
                id: 21,
                title: 'Delivery payouts',
                route: '/deliveryPayouts?tab=deliveryPayouts',
                allowedRoles: ['Admin'],
                showInSidebar: true,
                icon: 'Truck',
                get tint() { return TINTS.violet; },
            },
            {
                // Every JamboPay wallet account with its balance, and what WaziPOS links to it.
                // System super user only (backend payments/utils/jambopay_accounts.py).
                id: 96,
                title: 'Jambopay',
                route: '/jambopay?tab=jambopay',
                allowedRoles: ['Admin'],
                superuserOnly: true,
                showInSidebar: true,
                icon: 'Wallet',
                get tint() { return TINTS.violet; },
            },
            {
                // The main tenant's own JamboPay profile (GET /wallet/profile). System super user only
                // (backend payments/utils/jambopay_tenant_profile.py).
                id: 134,
                title: 'JamboPay profile',
                route: '/jambopayProfile?tab=jambopayProfile',
                allowedRoles: ['Admin'],
                superuserOnly: true,
                showInSidebar: true,
                icon: 'ShieldCheck',
                get tint() { return TINTS.violet; },
            },
            {
                // Business, vehicle and WaziPOS accounts recorded in WaziPOS, with balances and a total;
                // each with its last 20 pay-ins and payouts. Display only. System super user only
                // (backend payments/utils/db_accounts_admin.py).
                id: 136,
                title: 'Entity accounts',
                route: '/entityAccounts?tab=entityAccounts',
                allowedRoles: ['Admin'],
                superuserOnly: true,
                showInSidebar: true,
                icon: 'Building2',
                get tint() { return TINTS.violet; },
            },
            {
                // People's own WaziPOS wallets with balances and a total; each with its last 20
                // pay-ins and payouts. Display only. System super user only.
                id: 137,
                title: 'User accounts',
                route: '/userAccounts?tab=userAccounts',
                allowedRoles: ['Admin'],
                superuserOnly: true,
                showInSidebar: true,
                icon: 'Users',
                get tint() { return TINTS.violet; },
            },
            {
                // People on WaziPOS: create / edit, ID or passport, entity, SMS & call consent.
                id: 22,
                title: 'Users',
                route: '/users?tab=users',
                allowedRoles: ['Admin'],
                showInSidebar: true,
                icon: 'Users',
                get tint() { return TINTS.violet; },
            },
            {
                // Agents: commission rate, users / entities they registered, commission owed.
                id: 93,
                title: 'Agents',
                route: '/agents?tab=agents',
                allowedRoles: ['Admin'],
                showInSidebar: true,
                icon: 'HandCoins',
                get tint() { return TINTS.violet; },
            },
            {
                // Agent network: super agents to approve, flagged businesses, held earnings, payout cycles (backend network/).
                id: 97,
                title: 'Super agents',
                route: '/superAgents?tab=superAgents',
                allowedRoles: ['Admin'],
                showInSidebar: true,
                icon: 'Building2',
                get tint() { return TINTS.violet; },
            },
            {
                // Businesses' VAT declarations and KRA PIN certificates to check, eTIMS set-up (backend taxes app).
                id: 131,
                title: 'Tax checks',
                route: '/taxChecks?tab=taxChecks',
                allowedRoles: ['Admin'],
                showInSidebar: TAXES_ACTIVE, // hidden until eTIMS (utils/taxes.ts)
                icon: 'FileCheck',
                get tint() { return TINTS.violet; },
            },
            {
                // Earnings, payout cycle and stock-take constants; OTP for every change (authentication/system_settings.py).
                id: 98,
                title: 'System settings',
                route: '/systemSettings?tab=systemSettings',
                allowedRoles: ['Admin'],
                superuserOnly: true,
                showInSidebar: true,
                icon: 'Sliders',
                get tint() { return TINTS.violet; },
            },
            {
                // Stock takes sold by agents, and stocktakers' dues to pay out.
                id: 94,
                title: 'Stock takes',
                route: '/adminStockTakes?tab=adminStockTakes',
                allowedRoles: ['Admin'],
                showInSidebar: true,
                icon: 'ClipboardCheck',
                get tint() { return TINTS.violet; },
            },
            {
                // Boda rides: live map, trips, riders to approve, problems, fares and the on/off switch.
                id: 802,
                title: 'Boda rides',
                route: '/bodaRides',
                allowedRoles: ['Admin'],
                showInSidebar: true,
                icon: 'Bike',
                get tint() { return TINTS.orange; },
            },
            {
                // Pickups and lorries for hire: jobs, problems, tokens and prices by size, and the on/off switch.
                id: 808,
                title: 'Pickup & lorry hire',
                route: '/haulageAdmin',
                allowedRoles: ['Admin'],
                showInSidebar: true,
                icon: 'Truck',
                get tint() { return TINTS.orange; },
            },
            {
                // Delivery companies and couriers, their riders / drivers and vehicles: whitelisted centrally.
                id: 95,
                title: 'Delivery providers',
                route: '/deliveryProviders?tab=deliveryProviders',
                allowedRoles: ['Admin'],
                showInSidebar: true,
                icon: 'Truck',
                get tint() { return TINTS.orange; },
            },
            {
                // Read only: couriers' rate charts, intracity couriers' rates + riders with status,
                // transport fare charts (components/admin/operatorCharts, backend logistics/admin_charts.py).
                id: 99,
                title: 'Operator charts',
                route: '/operatorCharts',
                allowedRoles: ['Admin'],
                showInSidebar: true,
                icon: 'FileText',
                get tint() { return TINTS.orange; },
            },
            {
                // Every conversation between a business and a job seeker (WaziPOS sees them all;
                // flagged = someone tried to share a phone number, email or chat link).
                id: 132,
                title: 'Job conversations',
                route: '/jobConversations?tab=jobConversations',
                allowedRoles: ['Admin'],
                showInSidebar: true,
                icon: 'MessageSquare',
                get tint() { return TINTS.violet; },
            },
            {
                // Every request to the API: IP, signed-in user and business, action.
                id: 92,
                title: 'Access logs',
                route: '/accessLogs?tab=accessLogs',
                allowedRoles: ['Admin'],
                showInSidebar: true,
                icon: 'Activity',
                get tint() { return TINTS.violet; },
            },
            {
                id: 17,
                title: 'Subscription payments',
                route: '/subscriptionPayments?tab=subscriptionPayments',
                allowedRoles: ['Admin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin', 'GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin'],
                showInSidebar: true,
                icon: 'ReceiptText',
                get tint() { return TINTS.violet; },
            },
            {
                id: 18,
                title: 'Subscriptions',
                route: '/subscriptions?tab=subscriptions',
                allowedRoles: ['Admin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin', 'GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin'],
                showInSidebar: true,
                icon: 'CalendarCheck',
                get tint() { return TINTS.violet; },
            },
        ],
    },
    {
        // Agents sign up users, then their businesses, and earn a share of the
        // subscription fees (backend authentication/agents.py). The "Agent" role
        // is added to the login token for active agents.
        id: 18,
        title: 'Agent Panel',
        route: '/agentUsers',
        allowedRoles: ['Agent'],
        showInSidebar: true,
        icon: 'HandCoins',
        get tint() { return TINTS.emerald; },
        subRoutes: [
            {
                // Tier, businesses, starter tokens, support log, leads, referral link (components/network/AgentDesk).
                id: 6,
                title: 'Agent desk',
                route: '/agentNetwork',
                allowedRoles: ['Agent'],
                showInSidebar: true,
                icon: 'Briefcase',
                get tint() { return TINTS.emerald; },
            },            {
                id: 1,
                title: 'My users',
                route: '/agentUsers?tab=agentUsers',
                allowedRoles: ['Agent'],
                showInSidebar: true,
                icon: 'Users',
                get tint() { return TINTS.emerald; },
            },
            {
                id: 2,
                title: 'My entities',
                route: '/agentEntities?tab=agentEntities',
                allowedRoles: ['Agent'],
                showInSidebar: true,
                icon: 'Store',
                get tint() { return TINTS.emerald; },
            },
            {
                // Field assistants (hired by the agent; they also do stock takes): Agent desk → Field assistants.
                id: 4,
                title: 'Field assistants',
                route: '/agentNetwork?tab=team',
                allowedRoles: ['Agent'],
                showInSidebar: true,
                icon: 'ClipboardList',
                get tint() { return TINTS.emerald; },
            },
            {
                // Paid stock takes sold to the agent's businesses (stocktakes/).
                id: 5,
                title: 'Stock takes',
                route: '/agentStockTakes?tab=agentStockTakes',
                allowedRoles: ['Agent'],
                showInSidebar: true,
                icon: 'ClipboardCheck',
                get tint() { return TINTS.emerald; },
            },
            {
                // Earnings (bounties, usage share, field work, older commissions) and payouts: the agent desk.
                id: 3,
                title: 'My earnings',
                route: '/agentNetwork?tab=overview',
                allowedRoles: ['Agent'],
                showInSidebar: true,
                icon: 'Wallet',
                get tint() { return TINTS.emerald; },
            },
        ],
    },
    {
        // Onboarders: an agent's helpers. Create-only stock entry for the
        // businesses they're attached to, on the agent's dates (backend
        // authentication/onboarders.py). "Onboarder" role is added on login.
        id: 20,
        title: 'Field work',
        route: '/onboarding',
        allowedRoles: ['Onboarder', 'FieldAssistant'],
        showInSidebar: true,
        icon: 'ClipboardList',
        get tint() { return TINTS.emerald; },
        subRoutes: [
            { id: 1, title: 'Add stock', route: '/onboarding?tab=onboarding', allowedRoles: ['Onboarder', 'FieldAssistant'], showInSidebar: true, icon: 'PackagePlus', get tint() { return TINTS.emerald; } },
            // Paid stock takes: blind counts on the booked days (stocktakes/).
            { id: 2, title: 'Stock takes', route: '/stockTaking?tab=stockTaking', allowedRoles: ['Onboarder', 'FieldAssistant'], showInSidebar: true, icon: 'ClipboardCheck', get tint() { return TINTS.emerald; } },
        ],
    },
    {
        // A business's stock takes (its super admin): pay, review counted vs book,
        // decide what changes (stocktakes/, vendor endpoint).
        id: 21,
        title: 'Stock takes',
        route: '/stockTakes?tab=stockTakes',
        allowedRoles: ['GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin', 'GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin', 'RestaurantSuperAdmin', 'HotelSuperAdmin'],
        showInSidebar: true,
        icon: 'ClipboardCheck',
        get tint() { return TINTS.indigo; },
    },
    {
        // Distributors sell to wholesalers as wholesalers sell to retailers
        // (backend distributors/api.py, services/).
        id: 22,
        title: 'Distributors',
        entityTypes: DISTRIBUTOR_TYPES,
        titleFor: { GeneralDistributor: 'Distribution', PharmaceuticalDistributor: 'Pharma Distribution', AgrovetDistributor: 'Agrovet Distribution' },
        route: '/distributorOrders',
        allowedRoles: ['GeneralDistributorSuperAdmin', 'PharmaceuticalDistributorSuperAdmin', 'AgrovetDistributorSuperAdmin'],
        showInSidebar: true,
        icon: 'Truck',
        get tint() { return TINTS.indigo; },
        subRoutes: [
            { id: 1, title: 'Wholesaler orders', route: '/distributorOrders?tab=distributorOrders', allowedRoles: ['GeneralDistributorSuperAdmin', 'PharmaceuticalDistributorSuperAdmin', 'AgrovetDistributorSuperAdmin'], showInSidebar: true, icon: 'ClipboardList', get tint() { return TINTS.indigo; } },
            { id: 2, title: 'Stock', route: '/distributorStock?tab=distributorStock', allowedRoles: ['GeneralDistributorSuperAdmin', 'PharmaceuticalDistributorSuperAdmin', 'AgrovetDistributorSuperAdmin'], showInSidebar: true, icon: 'Boxes', get tint() { return TINTS.indigo; } },
            { id: 41, title: 'Sizes & colours', route: '/distributorVariants', allowedRoles: ['GeneralDistributorSuperAdmin', 'PharmaceuticalDistributorSuperAdmin', 'AgrovetDistributorSuperAdmin'], showInSidebar: true, icon: 'Shirt', get tint() { return TINTS.indigo; } },
            { id: 43, title: 'Items & prices', route: '/distributorItems', allowedRoles: ['GeneralDistributorSuperAdmin', 'PharmaceuticalDistributorSuperAdmin', 'AgrovetDistributorSuperAdmin'], showInSidebar: true, icon: 'ReceiptText', get tint() { return TINTS.indigo; } },
            { id: 3, title: 'Discounts', route: '/distributorDiscounts?tab=distributorDiscounts', allowedRoles: ['GeneralDistributorSuperAdmin', 'PharmaceuticalDistributorSuperAdmin', 'AgrovetDistributorSuperAdmin'], showInSidebar: true, icon: 'BadgePercent', get tint() { return TINTS.indigo; } },
            // Distributors buy from manufacturers remotely (manufacturers/buy).
            { id: 4, title: 'Buy from manufacturers', route: '/manufacturerMarketplace?tab=manufacturerMarketplace', allowedRoles: ['GeneralDistributorSuperAdmin', 'PharmaceuticalDistributorSuperAdmin', 'AgrovetDistributorSuperAdmin'], showInSidebar: true, icon: 'ShoppingBasket', get tint() { return TINTS.indigo; } },
            { id: 5, title: 'Manufacturer orders', route: '/manufacturerPurchases?tab=manufacturerPurchases', allowedRoles: ['GeneralDistributorSuperAdmin', 'PharmaceuticalDistributorSuperAdmin', 'AgrovetDistributorSuperAdmin'], showInSidebar: true, icon: 'PackageOpen', get tint() { return TINTS.indigo; } },
        ],
    },
    {
        // Manufacturers (and book publishers, who sell their titles the same way): the product
        // master (the source of every product on WaziPOS), production batches, discounts and
        // distributors' orders (backend manufacturers/api.py).
        id: 23,
        title: 'Manufacturers',
        entityTypes: MANUFACTURER_TYPES,
        titleFor: { GeneralManufacturer: 'Manufacturing', PharmaceuticalManufacturer: 'Pharma Manufacturing', AgrovetManufacturer: 'Agrovet Manufacturing', Publisher: 'Publishing' },
        route: '/manufacturerProducts',
        allowedRoles: ['GeneralManufacturerSuperAdmin', 'PharmaceuticalManufacturerSuperAdmin', 'AgrovetManufacturerSuperAdmin', 'PublisherSuperAdmin'],
        showInSidebar: true,
        icon: 'Factory',
        get tint() { return TINTS.amber; },
        subRoutes: [
            { id: 1, title: 'Products', route: '/manufacturerProducts?tab=manufacturerProducts', allowedRoles: ['GeneralManufacturerSuperAdmin', 'PharmaceuticalManufacturerSuperAdmin', 'AgrovetManufacturerSuperAdmin', 'PublisherSuperAdmin'], showInSidebar: true, icon: 'Package', get tint() { return TINTS.amber; } },
            { id: 2, title: 'Batches', route: '/manufacturerBatches?tab=manufacturerBatches', allowedRoles: ['GeneralManufacturerSuperAdmin', 'PharmaceuticalManufacturerSuperAdmin', 'AgrovetManufacturerSuperAdmin', 'PublisherSuperAdmin'], showInSidebar: true, icon: 'Boxes', get tint() { return TINTS.amber; } },
            { id: 41, title: 'Sizes & colours', route: '/manufacturerVariants', allowedRoles: ['GeneralManufacturerSuperAdmin', 'PharmaceuticalManufacturerSuperAdmin', 'AgrovetManufacturerSuperAdmin'], showInSidebar: true, icon: 'Shirt', get tint() { return TINTS.amber; } },
            { id: 43, title: 'Items & prices', route: '/manufacturerItems', allowedRoles: ['GeneralManufacturerSuperAdmin', 'PharmaceuticalManufacturerSuperAdmin', 'AgrovetManufacturerSuperAdmin', 'PublisherSuperAdmin'], showInSidebar: true, icon: 'ReceiptText', get tint() { return TINTS.amber; } },
            { id: 3, title: 'Discounts', route: '/manufacturerDiscounts?tab=manufacturerDiscounts', allowedRoles: ['GeneralManufacturerSuperAdmin', 'PharmaceuticalManufacturerSuperAdmin', 'AgrovetManufacturerSuperAdmin', 'PublisherSuperAdmin'], showInSidebar: true, icon: 'BadgePercent', get tint() { return TINTS.amber; } },
            { id: 4, title: 'Distributor orders', route: '/manufacturerOrders?tab=manufacturerOrders', allowedRoles: ['GeneralManufacturerSuperAdmin', 'PharmaceuticalManufacturerSuperAdmin', 'AgrovetManufacturerSuperAdmin', 'PublisherSuperAdmin'], showInSidebar: true, icon: 'ClipboardList', get tint() { return TINTS.amber; } },
        ],
    },
    {
        id: 3,
        title: 'Wholesalers',
        entityTypes: WHOLESALE_TYPES,
        titleFor: { GeneralWholesaler: 'Wholesale', PharmaceuticalWholesaler: 'Pharma Wholesale', AgrovetWholesaler: 'Agrovet Wholesale' },
        route: '/routes',
        allowedRoles: ['GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin'],
        showInSidebar: true,
        icon: 'Warehouse',
        get tint() { return TINTS.sky; },
        subRoutes: [
            {
                // Wholesalers buy from distributors remotely (distributors/buy).
                id: 20,
                title: 'Buy from distributors',
                route: '/distributorMarketplace?tab=distributorMarketplace',
                allowedRoles: ['GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin'],
                showInSidebar: true,
                icon: 'ShoppingBasket',
                get tint() { return TINTS.sky; },
            },
            {
                id: 21,
                title: 'Distributor orders',
                route: '/distributorPurchases?tab=distributorPurchases',
                allowedRoles: ['GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin'],
                showInSidebar: true,
                icon: 'PackageOpen',
                get tint() { return TINTS.sky; },
            },
            {
                id: 1,
                title: 'New Order',
                route: '/newWholesaleOrder?tab=newWholesaleOrder',
                allowedRoles: ['GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin'],
                showInSidebar: true,
                icon: 'PlusCircle',
                get tint() { return TINTS.sky; },
            },
            {
                id: 2,
                title: 'Retailer Orders',
                route: '/retailerOrders?tab=retailerOrders',
                allowedRoles: ['GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin'],
                showInSidebar: true,
                icon: 'Truck',
                get tint() { return TINTS.sky; },
            },
            {
                // Paid retailer orders: prepare, pack, hand over or dispatch.
                id: 90,
                title: 'Fulfilment',
                route: '/retailerOrderFulfilment?tab=retailerOrderFulfilment',
                allowedRoles: ['GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin'],
                showInSidebar: true,
                icon: 'PackageCheck',
                get tint() { return TINTS.sky; },
            },
            {
                id: 3,
                title: 'Inventory',
                route: '/inventory?tab=inventory',
                allowedRoles: ['GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin'],
                showInSidebar: true,
                icon: 'Boxes',
                get tint() { return TINTS.sky; },
            },
            {
                // Sizes & colours (products/variants.py): each size / colour is its own stock line.
                id: 41,
                title: 'Sizes & colours',
                route: '/wholesalerVariants',
                allowedRoles: ['GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin'],
                showInSidebar: true,
                icon: 'Shirt',
                get tint() { return TINTS.sky; },
            },
            {
                // The business's SKUs: one price per item, code, reorder level, listing (products/skus.py).
                id: 43,
                title: 'Items & prices',
                route: '/wholesalerItems',
                allowedRoles: ['GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin'],
                showInSidebar: true,
                icon: 'ReceiptText',
                get tint() { return TINTS.sky; },
            },
            {
                id: 92,
                title: 'Forecasting',
                route: '/wholesaleForecasting',
                allowedRoles: ['GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin'],
                showInSidebar: true,
                icon: 'TrendingUp',
                get tint() { return TINTS.sky; },
            },
            {
                id: 4,
                title: 'Payments',
                route: '/wholesalePayments?tab=wholesalePayments',
                allowedRoles: ['GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin'],
                showInSidebar: true,
                icon: 'Banknote',
                get tint() { return TINTS.sky; },
            },
            {
                id: 5,
                title: 'Products Requests',
                route: '/productsRequests?tab=productsRequests',
                allowedRoles: ['GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin'],
                showInSidebar: true,
                icon: 'ClipboardList',
                get tint() { return TINTS.sky; },
            },
            {
                id: 6,
                title: 'Campaigns',
                route: '/wholesalerCampaigns?tab=wholesalerCampaigns',
                allowedRoles: ['GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin'],
                showInSidebar: true,
                icon: 'Megaphone',
                get tint() { return TINTS.sky; },
            },
            {
                id: 7,
                title: 'Price Discounts',
                route: '/priceDiscounts?tab=priceDiscounts',
                allowedRoles: ['GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin'],
                showInSidebar: true,
                icon: 'BadgePercent',
                get tint() { return TINTS.sky; },
            },
            {
                id: 8,
                title: 'Quantity Discounts',
                route: '/quantityDiscounts?tab=quantityDiscounts',
                allowedRoles: ['GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin'],
                showInSidebar: true,
                icon: 'Gift',
                get tint() { return TINTS.sky; },
            },
            {
                id: 9,
                title: 'Receipts & Returns',
                route: '/wholesalerReceiptsReturns?tab=wholesalerReceiptsReturns',
                allowedRoles: ['GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin'],
                showInSidebar: true,
                icon: 'Undo2',
                get tint() { return TINTS.sky; },
            },
        ],
    },
    {
        // Wi-Fi hotspot businesses (entity type InternetServiceProvider):
        // routers, packages, connected customers and their payments.
        id: 91,
        title: 'Wi-Fi Hotspots',
        entityTypes: ['InternetServiceProvider'],
        route: '/wifiRouters',
        allowedRoles: ['Admin', 'InternetServiceProviderSuperAdmin'],
        showInSidebar: true,
        icon: 'Wifi',
        get tint() { return TINTS.sky; },
        subRoutes: [
            {
                id: 1,
                title: 'Routers',
                route: '/wifiRouters',
                allowedRoles: ['Admin', 'InternetServiceProviderSuperAdmin'],
                showInSidebar: true,
                icon: 'Wifi',
                get tint() { return TINTS.sky; },
            },
            {
                id: 2,
                title: 'Packages',
                route: '/wifiTarrifs',
                allowedRoles: ['Admin', 'InternetServiceProviderSuperAdmin'],
                showInSidebar: true,
                icon: 'Tag',
                get tint() { return TINTS.sky; },
            },
            {
                id: 3,
                title: 'Subscriptions',
                route: '/wifiSubscriptions',
                allowedRoles: ['Admin', 'InternetServiceProviderSuperAdmin'],
                showInSidebar: true,
                icon: 'Users',
                get tint() { return TINTS.sky; },
            },
            {
                id: 4,
                title: 'Payments',
                route: '/wifiPayments',
                allowedRoles: ['Admin', 'InternetServiceProviderSuperAdmin'],
                showInSidebar: true,
                icon: 'Wallet',
                get tint() { return TINTS.sky; },
            },
            {
                // Smart TVs, TV boxes, consoles: no browser, so let in by MAC once paid.
                // Includes the router set-up manual and how TV payments work.
                id: 5,
                title: 'Smart TVs & devices',
                route: '/wifiDevices',
                allowedRoles: ['Admin', 'InternetServiceProviderSuperAdmin'],
                showInSidebar: true,
                icon: 'Tv',
                get tint() { return TINTS.sky; },
            },
        ],
    },
    {
        // Running a restaurant (an entity of type Restaurant): orders & table
        // bookings board, the menu, and tables. Customers use the Restaurants tab.
        // Hotels have their own section below (same screens + accommodation).
        id: 17,
        title: 'Restaurant',
        entityTypes: ['Restaurant'],
        route: '/restaurantOrders',
        allowedRoles: ['Admin', 'RestaurantSuperAdmin'],
        showInSidebar: true,
        icon: 'UtensilsCrossed',
        get tint() { return TINTS.orange; },
        subRoutes: [
            { id: 44, title: 'Items & prices', route: '/retailerItems', allowedRoles: ['Admin', 'RestaurantSuperAdmin'], showInSidebar: true, icon: 'ReceiptText', get tint() { return TINTS.orange; } },
            {
                // The restaurant POS: food and drinks for a walk-in customer, paid at the counter.
                id: 8,
                title: 'New order',
                route: '/newRestaurantOrder',
                allowedRoles: ['Admin', 'RestaurantSuperAdmin'],
                showInSidebar: true,
                icon: 'PlusCircle',
                get tint() { return TINTS.orange; },
            },
            { id: 1, title: 'Orders & bookings', route: '/restaurantOrders', allowedRoles: ['Admin', 'RestaurantSuperAdmin'], showInSidebar: true, icon: 'ClipboardList', get tint() { return TINTS.orange; } },
            { id: 2, title: 'Menu', route: '/restaurantMenu', allowedRoles: ['Admin', 'RestaurantSuperAdmin'], showInSidebar: true, icon: 'BookOpen', get tint() { return TINTS.orange; } },
            { id: 3, title: 'Tables', route: '/restaurantTables', allowedRoles: ['Admin', 'RestaurantSuperAdmin'], showInSidebar: true, icon: 'Layers', get tint() { return TINTS.orange; } },
            // Customers' own dishes (ingredients + instructions) to price.
            { id: 4, title: 'Custom requests', route: '/restaurantRecipeRequests', allowedRoles: ['Admin', 'RestaurantSuperAdmin'], showInSidebar: true, icon: 'ClipboardCheck', get tint() { return TINTS.orange; } },
            { id: 5, title: 'Ingredients', route: '/restaurantIngredients', allowedRoles: ['Admin', 'RestaurantSuperAdmin'], showInSidebar: true, icon: 'Boxes', get tint() { return TINTS.orange; } },
            // Drinks billed apart from food: bottles & tots, tabs, bar stock (offline-first).
            { id: 6, title: 'Bar', route: '/restaurantBar', allowedRoles: ['Admin', 'RestaurantSuperAdmin'], showInSidebar: true, icon: 'ShoppingCart', get tint() { return TINTS.orange; } },
            // Food stock, cleaning materials, utilities, packaging (offline-first).
            { id: 7, title: 'Supplies', route: '/restaurantSupplies', allowedRoles: ['Admin', 'RestaurantSuperAdmin'], showInSidebar: true, icon: 'Package', get tint() { return TINTS.orange; } },
            { id: 9, title: 'Forecasting', route: '/restaurantForecast', allowedRoles: ['Admin', 'RestaurantSuperAdmin'], showInSidebar: true, icon: 'TrendingUp', get tint() { return TINTS.orange; } },
        ],
    },
    {
        // Running a hotel (an entity of type Hotel): its own section — accommodation
        // (stays, rooms) plus the restaurant screens for its kitchen and bar, worded
        // for a hotel (app/(hotel)). Customers use the Hotels tab.
        id: 19,
        title: 'Hotel',
        entityTypes: ['Hotel'],
        route: '/hotelBookings',
        allowedRoles: ['HotelSuperAdmin'],
        showInSidebar: true,
        icon: 'BedDouble',
        get tint() { return TINTS.teal; },
        subRoutes: [
            { id: 44, title: 'Items & prices', route: '/retailerItems', allowedRoles: ['HotelSuperAdmin'], showInSidebar: true, icon: 'ReceiptText', get tint() { return TINTS.teal; } },
            // The front desk: stays, check-in / out, payment.
            { id: 1, title: 'Stays', route: '/hotelBookings', allowedRoles: ['HotelSuperAdmin'], showInSidebar: true, icon: 'CalendarCheck', get tint() { return TINTS.teal; } },
            // The rooms guests can book.
            { id: 2, title: 'Rooms', route: '/hotelRooms', allowedRoles: ['HotelSuperAdmin'], showInSidebar: true, icon: 'BedDouble', get tint() { return TINTS.teal; } },
            // Laundry, transfers, spa…: charged to the guest's room, paid on one bill.
            { id: 12, title: 'Services', route: '/hotelServices', allowedRoles: ['HotelSuperAdmin'], showInSidebar: true, icon: 'Shirt', get tint() { return TINTS.teal; } },
            { id: 3, title: 'New order', route: '/newHotelOrder', allowedRoles: ['HotelSuperAdmin'], showInSidebar: true, icon: 'PlusCircle', get tint() { return TINTS.teal; } },
            { id: 4, title: 'Orders & bookings', route: '/hotelOrders', allowedRoles: ['HotelSuperAdmin'], showInSidebar: true, icon: 'ClipboardList', get tint() { return TINTS.teal; } },
            { id: 5, title: 'Menu', route: '/hotelMenu', allowedRoles: ['HotelSuperAdmin'], showInSidebar: true, icon: 'BookOpen', get tint() { return TINTS.teal; } },
            { id: 6, title: 'Tables', route: '/hotelTables', allowedRoles: ['HotelSuperAdmin'], showInSidebar: true, icon: 'Layers', get tint() { return TINTS.teal; } },
            { id: 7, title: 'Custom requests', route: '/hotelRecipeRequests', allowedRoles: ['HotelSuperAdmin'], showInSidebar: true, icon: 'ClipboardCheck', get tint() { return TINTS.teal; } },
            { id: 8, title: 'Ingredients', route: '/hotelIngredients', allowedRoles: ['HotelSuperAdmin'], showInSidebar: true, icon: 'Boxes', get tint() { return TINTS.teal; } },
            { id: 9, title: 'Bar', route: '/hotelBar', allowedRoles: ['HotelSuperAdmin'], showInSidebar: true, icon: 'ShoppingCart', get tint() { return TINTS.teal; } },
            { id: 10, title: 'Supplies', route: '/hotelSupplies', allowedRoles: ['HotelSuperAdmin'], showInSidebar: true, icon: 'Package', get tint() { return TINTS.teal; } },
            { id: 11, title: 'Forecasting', route: '/hotelForecast', allowedRoles: ['HotelSuperAdmin'], showInSidebar: true, icon: 'TrendingUp', get tint() { return TINTS.teal; } },
        ],
    },
    {
        // Running a bar (entity type Bar): drinks and other bar items (cigarettes,
        // condoms, snacks…) — sell, tabs, stock — and supplies. No food, tables or
        // rooms (Bar ⊂ Restaurant ⊂ Hotel).
        id: 34,
        title: 'Bar',
        entityTypes: ['Bar'],
        route: '/barCounter',
        allowedRoles: ['BarSuperAdmin'],
        showInSidebar: true,
        icon: 'Wine',
        get tint() { return TINTS.amber; },
        subRoutes: [
            { id: 44, title: 'Items & prices', route: '/retailerItems', allowedRoles: ['BarSuperAdmin'], showInSidebar: true, icon: 'ReceiptText', get tint() { return TINTS.amber; } },
            { id: 1, title: 'Sell, tabs & stock', route: '/barCounter', allowedRoles: ['BarSuperAdmin'], showInSidebar: true, icon: 'Wine', get tint() { return TINTS.amber; } },
            { id: 2, title: 'Supplies', route: '/barSupplies', allowedRoles: ['BarSuperAdmin'], showInSidebar: true, icon: 'Package', get tint() { return TINTS.amber; } },
        ],
    },
    {
        // Transport companies, insurers, farms, parks, parking, realty and telcos: no screens of
        // their own yet. Their section holds what every business can do; add their screens here.
        id: 37,
        title: 'Business',
        entityTypes: GENERAL_BUSINESS_TYPES,
        titleFor: GENERAL_BUSINESS_NAMES,
        route: '/addStaff',
        allowedRoles: GENERAL_BUSINESS_ADMINS,
        showInSidebar: true,
        icon: 'Building2',
        get tint() { return TINTS.slate; },
        subRoutes: [
            { id: 1, title: 'Add a person', route: '/addStaff', allowedRoles: GENERAL_BUSINESS_ADMINS, showInSidebar: true, icon: 'UserPlus', get tint() { return TINTS.slate; } },
            { id: 2, title: 'Post & hire', route: '/jobAdverts', allowedRoles: GENERAL_BUSINESS_ADMINS, showInSidebar: true, icon: 'Megaphone', get tint() { return TINTS.slate; } },
            { id: 3, title: 'My businesses', route: '/accounts', allowedRoles: GENERAL_BUSINESS_ADMINS, showInSidebar: true, icon: 'Building2', get tint() { return TINTS.slate; } },
        ],
    },
    {
        // Transport console (components/transport): fares chart, fleet, crew, trips, takings,
        // dues, intercity journeys; and the crew desk for drivers, conductors and riders.
        id: 39,
        title: 'Transport',
        entityTypes: TRANSPORT_TYPES,
        saccoDoes: ['MATATU', 'BODABODA'],
        route: '/transport',
        allowedRoles: [...TRANSPORT_OPERATORS, 'Anyone'],
        showInSidebar: true,
        icon: 'Bus',
        get tint() { return TINTS.sky; },
        subRoutes: [
            { id: 1, title: 'Overview', route: '/transport', allowedRoles: TRANSPORT_OPERATORS, showInSidebar: true, icon: 'LayoutDashboard', get tint() { return TINTS.sky; } },
            { id: 2, saccoDoes: ['MATATU'], title: 'Routes & fares', route: '/transport?tab=routes', allowedRoles: TRANSPORT_OPERATORS, showInSidebar: true, icon: 'Route', get tint() { return TINTS.sky; } },
            { id: 3, title: 'Vehicles', route: '/transport?tab=fleet', allowedRoles: TRANSPORT_OPERATORS, showInSidebar: true, icon: 'Bus', get tint() { return TINTS.sky; } },
            { id: 4, title: 'Crew', route: '/transport?tab=crew', allowedRoles: TRANSPORT_OPERATORS, showInSidebar: true, icon: 'UsersRound', get tint() { return TINTS.sky; } },
            { id: 5, saccoDoes: ['MATATU'], title: 'Trips', route: '/transport?tab=trips', allowedRoles: TRANSPORT_OPERATORS, showInSidebar: true, icon: 'Clock', get tint() { return TINTS.sky; } },
            { id: 6, title: 'Takings', route: '/transport?tab=takings', allowedRoles: TRANSPORT_OPERATORS, showInSidebar: true, icon: 'Banknote', get tint() { return TINTS.sky; } },
            { id: 7, title: 'Dues', route: '/transport?tab=dues', allowedRoles: TRANSPORT_OPERATORS, showInSidebar: true, icon: 'CalendarDays', get tint() { return TINTS.sky; } },
            { id: 8, saccoDoes: ['MATATU'], title: 'Intercity', route: '/transport?tab=intercity', allowedRoles: TRANSPORT_OPERATORS, showInSidebar: true, icon: 'Map', get tint() { return TINTS.sky; } },
            // Long-distance operators: every office nationwide and the fare between each pair.
            { id: 9, saccoDoes: ['MATATU'], title: 'Offices & fares', route: '/transport?tab=offices', allowedRoles: TRANSPORT_OPERATORS, showInSidebar: true, icon: 'Building2', get tint() { return TINTS.sky; } },
            { id: 9, saccoDoes: ['MATATU'], title: 'Crew desk', route: '/crewDesk', allowedRoles: ['Anyone'], showInSidebar: true, icon: 'Receipt', get tint() { return TINTS.sky; } },
            // The rider form: ID and photos, phone code, wallet and motorcycle (components/staff/RiderForm).
            { id: 804, saccoDoes: ['BODABODA'], entityTypes: ['Sacco'], title: 'Add a bodaboda rider', route: '/addStaff?category=BODABODA', allowedRoles: ['SaccoSuperAdmin'], showInSidebar: true, icon: 'UserPlus', get tint() { return TINTS.sky; } },
            // Boda riders: go online, take rides, earnings (backend rides/).
            { id: 803, saccoDoes: ['BODABODA'], title: 'Boda ride desk', route: '/rideDesk', allowedRoles: ['Anyone'], showInSidebar: true, icon: 'Bike', get tint() { return TINTS.sky; } },
        ],
    },
    {
        // Team: express "add a person" (IPRS ID check, photos, phone code, passwords) for every
        // business's super admin. Manufacturers are left out: WaziPOS admins add their people.
        id: 36,
        title: 'Team',
        // Section link = Broadcasts, so /addStaff keeps exactly TEAM_ADMINS (utils/routeAccess
        // gives a section's own path the section's roles).
        route: '/broadcasts',
        allowedRoles: TEAM_SECTION,
        showInSidebar: true,
        icon: 'UserPlus',
        get tint() { return TINTS.violet; },
        subRoutes: [
            { id: 1, title: 'Add a person', route: '/addStaff', allowedRoles: TEAM_ADMINS, showInSidebar: true, icon: 'UserPlus', get tint() { return TINTS.violet; } },
            // Messages to staff and followers (app / SMS / email, scheduled): components/broadcasts/BroadcastsConsole.
            { id: 2, title: 'Broadcasts', route: '/broadcasts', allowedRoles: BROADCASTERS, showInSidebar: true, icon: 'Megaphone', get tint() { return TINTS.violet; } },
        ],
    },
    {
        // Tax: what kind of business it is, KRA PIN and certificates, VAT registration, tax
        // invoices, monthly VAT / turnover summaries, products' VAT classes (components/taxes).
        id: 121,
        title: 'Tax',
        route: '/taxDetails',
        allowedRoles: TAX_ADMINS,
        showInSidebar: TAXES_ACTIVE, // hidden until eTIMS (utils/taxes.ts)
        icon: 'Landmark',
        get tint() { return TINTS.slate; },
    },
    {
        // Super agents' owners / administrators: their network of agents and field assistants (components/network/SuperAgentConsole).
        id: 40,
        title: 'Super agent',
        route: '/superAgent',
        allowedRoles: ['SuperAgentSuperAdmin'],
        showInSidebar: true,
        icon: 'Building2',
        get tint() { return TINTS.emerald; },
    },
    {
        // Everyone: identity checks, their network role and earnings, registering a super agent,
        // rating their business's agent (components/network/MyNetwork).
        id: 41,
        title: 'My network',
        route: '/myNetwork',
        allowedRoles: ['Anyone'],
        showInSidebar: true,
        icon: 'UsersRound',
        get tint() { return TINTS.emerald; },
    },
    {
        // WaziPOS AI: business admins ask Claude about their own business (read-only tools for its
        // type), paid per answer in WaziPOS tokens; opt-in daily check (components/assistant).
        id: 133,
        title: 'WaziPOS AI',
        route: '/assistant',
        allowedRoles: BROADCASTERS,
        showInSidebar: true,
        icon: 'Sparkles',
        get tint() { return TINTS.violet; },
    },
    {
        // Everyone: the WaziPOS AI console — ask anything, attach files, web search, code, charts and
        // documents; paid per answer from their own tokens (or a business's, for its admins)
        // (components/aiConsole, backend aiconsole/).
        id: 135,
        title: 'AI console',
        route: '/aiConsole',
        allowedRoles: ['Anyone'],
        showInSidebar: true,
        icon: 'Bot',
        get tint() { return TINTS.violet; },
    },
    {
        // Everyone: messages from businesses they follow (and where they work), and who they follow
        // with how each may reach them (components/broadcasts/MessagesHub).
        id: 38,
        title: 'Messages',
        route: '/inbox',
        allowedRoles: ['Anyone'],
        showInSidebar: true,
        icon: 'MessageSquare',
        get tint() { return TINTS.violet; },
        subRoutes: [
            { id: 1, title: 'Inbox', route: '/inbox', allowedRoles: ['Anyone'], showInSidebar: true, icon: 'MessageSquare', get tint() { return TINTS.violet; } },
            { id: 2, title: 'Following', route: '/inbox?tab=following', allowedRoles: ['Anyone'], showInSidebar: true, icon: 'HeartHandshake', get tint() { return TINTS.violet; } },
        ],
    },
    {
        // Running a barbershop, salon, garage or car wash: the appointment book (slots sized by each
        // service's time), bills (services + products, paid once), consumables, set-up.
        id: 35,
        title: 'Bookings',
        entityTypes: BOOKING_TYPES,
        titleFor: { Salon: 'Salon', Barbershop: 'Barbershop', Garage: 'Garage', CarWash: 'Car Wash' },
        route: '/salonAppointments',
        allowedRoles: ['BarbershopSuperAdmin', 'SalonSuperAdmin', 'GarageSuperAdmin', 'CarWashSuperAdmin'],
        showInSidebar: true,
        icon: 'Scissors',
        get tint() { return TINTS.pink; },
        subRoutes: [
            { id: 44, title: 'Items & prices', route: '/retailerItems', allowedRoles: ['BarbershopSuperAdmin', 'SalonSuperAdmin', 'GarageSuperAdmin', 'CarWashSuperAdmin'], showInSidebar: true, icon: 'ReceiptText', get tint() { return TINTS.pink; } },
            { id: 1, title: 'Appointments', route: '/salonAppointments', allowedRoles: ['BarbershopSuperAdmin', 'SalonSuperAdmin', 'GarageSuperAdmin', 'CarWashSuperAdmin'], showInSidebar: true, icon: 'CalendarCheck', get tint() { return TINTS.pink; } },
            { id: 2, title: 'Sales & bills', route: '/salonSales', allowedRoles: ['BarbershopSuperAdmin', 'SalonSuperAdmin', 'GarageSuperAdmin', 'CarWashSuperAdmin'], showInSidebar: true, icon: 'ReceiptText', get tint() { return TINTS.pink; } },
            { id: 3, title: 'Stock & supplies', route: '/salonStock', allowedRoles: ['BarbershopSuperAdmin', 'SalonSuperAdmin', 'GarageSuperAdmin', 'CarWashSuperAdmin'], showInSidebar: true, icon: 'Boxes', get tint() { return TINTS.pink; } },
            { id: 4, title: 'Services & hours', route: '/salonSetup', allowedRoles: ['BarbershopSuperAdmin', 'SalonSuperAdmin', 'GarageSuperAdmin', 'CarWashSuperAdmin'], showInSidebar: true, icon: 'Sliders', get tint() { return TINTS.pink; } },
        ],
    },
    {
        // Deliveries: a seller's setup (delivery persons, rates, partners) and
        // every user's own delivery jobs (anyone can be a delivery person).
        id: 16,
        title: 'Deliveries',
        titleFor: { Courier: 'Courier', Delivery: 'Delivery' },
        route: '/myDeliveries',
        allowedRoles: ['Client', 'Admin', 'GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin', 'RestaurantSuperAdmin', 'HotelSuperAdmin', 'BarSuperAdmin', 'BarbershopSuperAdmin', 'SalonSuperAdmin', 'GarageSuperAdmin', 'CarWashSuperAdmin', 'DeliverySuperAdmin', 'CourierSuperAdmin', 'GeneralDistributorSuperAdmin', 'PharmaceuticalDistributorSuperAdmin', 'AgrovetDistributorSuperAdmin'],
        showInSidebar: true,
        icon: 'Truck',
        get tint() { return TINTS.orange; },
        subRoutes: [
            {
                // Couriers' and delivery companies' own staff: parcels, riders on duty, fleet, money.
                id: 8,
                title: 'Courier dashboard',
                route: '/courierDashboard?tab=courierDashboard',
                allowedRoles: ['CourierSuperAdmin', 'DeliverySuperAdmin'],
                showInSidebar: true,
                icon: 'LayoutDashboard',
                get tint() { return TINTS.orange; },
            },
            {
                id: 1,
                title: 'My deliveries',
                route: '/myDeliveries',
                allowedRoles: ['Client', 'Admin', 'GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin', 'RestaurantSuperAdmin', 'HotelSuperAdmin', 'BarSuperAdmin', 'BarbershopSuperAdmin', 'SalonSuperAdmin', 'GarageSuperAdmin', 'CarWashSuperAdmin', 'DeliverySuperAdmin', 'CourierSuperAdmin', 'GeneralDistributorSuperAdmin', 'PharmaceuticalDistributorSuperAdmin', 'AgrovetDistributorSuperAdmin'],
                showInSidebar: true,
                icon: 'Bike',
                get tint() { return TINTS.orange; },
            },
            {
                // Sellers: own delivery persons + delivery jobs from pending orders, assigned by
                // admin or staff (logistics/utils/delivery_team.py). No persons = pickup only.
                id: 10,
                title: 'Delivery team',
                route: '/deliveryTeam?tab=deliveryTeam',
                allowedRoles: ['Admin', 'GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin', 'RestaurantSuperAdmin', 'HotelSuperAdmin', 'BarSuperAdmin', 'BarbershopSuperAdmin', 'SalonSuperAdmin', 'GarageSuperAdmin', 'CarWashSuperAdmin', 'DeliverySuperAdmin', 'CourierSuperAdmin', 'GeneralDistributorSuperAdmin', 'PharmaceuticalDistributorSuperAdmin', 'AgrovetDistributorSuperAdmin'],
                showInSidebar: true,
                icon: 'Users',
                get tint() { return TINTS.orange; },
            },
            {
                id: 2,
                title: 'Delivery settings',
                route: '/deliverySettings?tab=deliverySettings',
                allowedRoles: ['Admin', 'GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin', 'RestaurantSuperAdmin', 'HotelSuperAdmin', 'BarSuperAdmin', 'BarbershopSuperAdmin', 'SalonSuperAdmin', 'GarageSuperAdmin', 'CarWashSuperAdmin', 'DeliverySuperAdmin', 'CourierSuperAdmin', 'GeneralDistributorSuperAdmin', 'PharmaceuticalDistributorSuperAdmin', 'AgrovetDistributorSuperAdmin'],
                showInSidebar: true,
                icon: 'Sliders',
                get tint() { return TINTS.orange; },
            },
            {
                // Own delivery vehicles: papers, running costs, trips (logistics/utils/fleet.py).
                id: 6,
                title: 'Fleet',
                route: '/deliveryFleet?tab=deliveryFleet',
                allowedRoles: ['Admin', 'GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin', 'RestaurantSuperAdmin', 'HotelSuperAdmin', 'BarSuperAdmin', 'BarbershopSuperAdmin', 'SalonSuperAdmin', 'GarageSuperAdmin', 'CarWashSuperAdmin', 'DeliverySuperAdmin', 'CourierSuperAdmin', 'GeneralDistributorSuperAdmin', 'PharmaceuticalDistributorSuperAdmin', 'AgrovetDistributorSuperAdmin'],
                showInSidebar: true,
                icon: 'Truck',
                get tint() { return TINTS.orange; },
            },
            {
                // Couriers publish what their long-haul legs cost (logistics/utils/rate_charts.py).
                id: 7,
                title: 'Rate charts',
                route: '/courierRates?tab=courierRates',
                allowedRoles: ['Admin', 'CourierSuperAdmin'],
                showInSidebar: true,
                icon: 'ReceiptText',
                get tint() { return TINTS.orange; },
            },
            {
                // Buyers pay once: goods to the seller on release, delivery pay to riders / couriers (payments.OrderPayouts).
                id: 9,
                title: 'Payouts',
                route: '/orderPayouts?tab=orderPayouts',
                allowedRoles: ['Client', 'Admin', 'GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin', 'RestaurantSuperAdmin', 'HotelSuperAdmin', 'BarSuperAdmin', 'BarbershopSuperAdmin', 'SalonSuperAdmin', 'GarageSuperAdmin', 'CarWashSuperAdmin', 'DeliverySuperAdmin', 'CourierSuperAdmin', 'GeneralDistributorSuperAdmin', 'PharmaceuticalDistributorSuperAdmin', 'AgrovetDistributorSuperAdmin'],
                showInSidebar: true,
                icon: 'Wallet',
                get tint() { return TINTS.emerald; },
            },
            {
                // Where a delivery person's earnings are paid (UserPayoutAccounts).
                id: 3,
                title: 'My payout accounts',
                route: '/myPayoutAccounts',
                allowedRoles: ['Client', 'Admin', 'GeneralWholesalerSuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin', 'RestaurantSuperAdmin', 'HotelSuperAdmin', 'BarSuperAdmin', 'BarbershopSuperAdmin', 'SalonSuperAdmin', 'GarageSuperAdmin', 'CarWashSuperAdmin', 'DeliverySuperAdmin', 'CourierSuperAdmin', 'GeneralDistributorSuperAdmin', 'PharmaceuticalDistributorSuperAdmin', 'AgrovetDistributorSuperAdmin'],
                showInSidebar: true,
                icon: 'Wallet',
                get tint() { return TINTS.orange; },
            },
        ],
    },
    {
        // General wholesalers: stock and restocking on the Business tab (was two sections,
        // "Orders" and "Inventory Control", pointing at the same two tabs).
        id: 4,
        title: 'Stock & orders',
        entityTypes: ['GeneralWholesaler'],
        route: '/(tabs)/business',
        allowedRoles: ['Admin', 'GeneralWholesalerSuperAdmin'],
        showInSidebar: true,
        icon: 'PackageCheck',
        get tint() { return TINTS.emerald; },
        subRoutes: [
            { id: 1, title: 'Stock Monitor', route: '/(tabs)/business?tab=stock', allowedRoles: ['Admin', 'GeneralWholesalerSuperAdmin'], showInSidebar: true, icon: 'Gauge', get tint() { return TINTS.emerald; } },
            { id: 2, title: 'Restock Orders', route: '/(tabs)/business?tab=orders', allowedRoles: ['Admin'], showInSidebar: true, icon: 'RotateCw', get tint() { return TINTS.emerald; } },
        ],
    },
    {
        id: 8,
        title: 'Account',
        // Its link is a placeholder (a section with items only opens / closes). The "Account"
        // and "Subscriptions" items were removed 2026-12-11: no such screen (subscriptions are
        // now WaziPOS Tokens, under Billing).
        route: '/accounts',
        // Shown to everyone signed in (My businesses / My Profile); each item keeps its own roles.
        allowedRoles: JOB_SEEKERS,
        showInSidebar: true,
        icon: 'UserCircle',
        get tint() { return TINTS.indigo; },
        subRoutes: [
            {
                id: 4,
                title: 'My businesses',
                // Strictly the businesses the signed-in user owns; switching asks them to sign in again.
                route: '/accounts',
                allowedRoles: JOB_SEEKERS,
                showInSidebar: true,
                icon: 'Building2',
                get tint() { return TINTS.indigo; },
            },
            {
                id: 3,
                title: 'My Profile',
                route: '/(tabs)/profile',
                allowedRoles: ['Client', 'Admin', 'GeneralWholesalerSuperAdmin'],
                showInSidebar: true,
                icon: 'UserCircle',
                get tint() { return TINTS.indigo; },
            },
        ],
    },
    {
        // Money out and the books, for every business.
        id: 9,
        title: 'Finance',
        route: '/(entities)/expenses',
        allowedRoles: ['Admin', 'GeneralWholesalerSuperAdmin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin', 'RestaurantSuperAdmin', 'HotelSuperAdmin', 'InternetServiceProviderSuperAdmin'],
        showInSidebar: true,
        icon: 'Wallet',
        get tint() { return TINTS.orange; },
        subRoutes: [
            {
                id: 1,
                title: 'Expenses',
                route: '/(entities)/expenses',
                allowedRoles: ['Admin', 'GeneralWholesalerSuperAdmin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin', 'RestaurantSuperAdmin', 'HotelSuperAdmin', 'InternetServiceProviderSuperAdmin'],
                showInSidebar: true,
                icon: 'Receipt',
                get tint() { return TINTS.orange; },
            },
            {
                id: 2,
                title: 'Expense Categories',
                route: '/(entities)/expenseCategories',
                allowedRoles: ['Admin', 'GeneralWholesalerSuperAdmin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin', 'PharmaceuticalWholesalerSuperAdmin', 'AgrovetWholesalerSuperAdmin', 'RestaurantSuperAdmin', 'HotelSuperAdmin', 'InternetServiceProviderSuperAdmin'],
                showInSidebar: true,
                icon: 'Tag',
                get tint() { return TINTS.orange; },
            },
            {
                id: 3,
                title: 'Accounts Ledger',
                route: '/(tabs)/business',
                allowedRoles: ['Admin', 'GeneralWholesalerSuperAdmin'],
                showInSidebar: true,
                icon: 'BookOpen',
                get tint() { return TINTS.orange; },
            },
        ],
    },
    {
        id: 13,
        title: 'Retailers',
        entityTypes: RETAIL_SHOPS,
        titleFor: SHOP_NAMES,
        route: '/routes',
        allowedRoles: ['Admin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin', ...PHARMACY_RX_ROLES],
        showInSidebar: true,
        icon: 'Users',
        get tint() { return TINTS.sky; },
        subRoutes: [
            {
                // Owner-away protection: shifts, blind cash counts, staff vs owner sales, commissions, alerts.
                id: 96,
                title: 'Shop guard',
                route: '/shopGuard?tab=shopGuard',
                allowedRoles: ['Admin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin'],
                showInSidebar: true,
                icon: 'ClipboardCheck',
                get tint() { return TINTS.red; },
            },
            {
                // Staff: clock in / out with a blind cash count; their sales commission.
                id: 97,
                title: 'My shift',
                route: '/myShift?tab=myShift',
                allowedRoles: ['Admin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin'],
                showInSidebar: true,
                icon: 'CalendarDays',
                get tint() { return TINTS.emerald; },
            },
            {
                id: 1,
                title: 'New Customer Order',
                route: '/newCustomerOrder?tab=newCustomerOrder',
                allowedRoles: ['Admin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin'],
                showInSidebar: true,
                icon: 'PackagePlus',
                get tint() { return TINTS.sky; },
            },
            {
                id: 2,
                title: 'Customer Orders',
                route: '/customerOrders?tab=customerOrders',
                allowedRoles: ['Admin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin'],
                showInSidebar: true,
                icon: 'ListOrdered',
                get tint() { return TINTS.sky; },
            },
            {
                // Paid customer orders: prepare, pack, hand over or dispatch.
                id: 90,
                title: 'Fulfilment',
                route: '/customerOrderFulfilment?tab=customerOrderFulfilment',
                allowedRoles: ['Admin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin'],
                showInSidebar: true,
                icon: 'PackageCheck',
                get tint() { return TINTS.sky; },
            },
            {
                id: 3,
                title: 'Retailer Inventory',
                route: '/retailerInventory?tab=retailerInventory',
                allowedRoles: ['Admin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin'],
                showInSidebar: true,
                icon: 'PackageOpen',
                get tint() { return TINTS.sky; },
            },
            {
                // Boutiques: one item, many sizes / colours, each with its own stock and price.
                id: 41,
                title: 'Sizes & colours',
                route: '/boutiqueStock',
                entityTypes: ['Boutique', 'GeneralRetailer'],
                allowedRoles: ['Admin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'GeneralRetailerSuperAdmin'],
                showInSidebar: true,
                icon: 'Shirt',
                get tint() { return TINTS.sky; },
            },
            {
                // The shop's SKUs: one price per item, code, reorder level, online listing (products/skus.py).
                id: 43,
                title: 'Items & prices',
                route: '/retailerItems',
                allowedRoles: ['Admin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin'],
                showInSidebar: true,
                icon: 'ReceiptText',
                get tint() { return TINTS.sky; },
            },
            {
                // Pharmacies and agrovets: prescription-only and controlled sales (recorded at the till).
                id: 42,
                title: 'Dispensing register',
                entityTypes: ['PharmaceuticalRetailer', 'Dispensary', 'AgrovetRetailer'],
                route: '/dispensingRegister',
                allowedRoles: ['Admin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin', 'AgrovetRetailerSuperAdmin'],
                showInSidebar: true,
                icon: 'ClipboardList',
                get tint() { return TINTS.sky; },
            },
            {
                id: 4,
                title: 'Payments',
                route: '/customerOrderPayments?tab=customerOrderPayments',
                allowedRoles: ['Admin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin'],
                showInSidebar: true,
                icon: 'HandCoins',
                get tint() { return TINTS.sky; },
            },
            {
                id: 5,
                title: 'Requisitions',
                route: '/retailerRequisitions?tab=retailerRequisitions',
                allowedRoles: ['Admin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin'],
                showInSidebar: true,
                icon: 'ClipboardCheck',
                get tint() { return TINTS.sky; },
            },
            {
                id: 6,
                title: 'Forecasting',
                route: '/forecasting?tab=forecasting',
                allowedRoles: ['Admin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin'],
                showInSidebar: true,
                icon: 'TrendingUp',
                get tint() { return TINTS.sky; },
            },
            {
                id: 7,
                title: 'Request Drafts',
                route: '/requestDrafts?tab=requestDrafts',
                allowedRoles: ['GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin'],
                showInSidebar: true,
                icon: 'FileEdit',
                get tint() { return TINTS.sky; },
            },
            {
                id: 8,
                title: 'Retailer Indents',
                route: '/retailerIndents?tab=retailerIndents',
                allowedRoles: ['Admin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin'],
                showInSidebar: true,
                icon: 'FileCheck',
                get tint() { return TINTS.sky; },
            },
            {
                id: 9,
                title: 'Stock Outs',
                route: '/stockOuts?tab=stockOuts',
                allowedRoles: ['Admin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin'],
                showInSidebar: true,
                icon: 'AlertTriangle',
                get tint() { return TINTS.sky; },
            },
            {
                id: 10,
                title: 'Wholesale Marketplace',
                route: '/wholesaleMarketplace?tab=wholesaleMarketplace',
                allowedRoles: ['Admin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin'],
                showInSidebar: true,
                icon: 'Building2',
                get tint() { return TINTS.sky; },
            },
            {
                id: 11,
                title: 'Products Requests',
                route: '/productRequests?tab=productRequests',
                allowedRoles: ['Admin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin'],
                showInSidebar: true,
                icon: 'FileSearch',
                get tint() { return TINTS.sky; },
            },
            {
                id: 12,
                title: 'Opted In Campaigns',
                route: '/retailerCampaigns?tab=retailerCampaigns',
                allowedRoles: ['Admin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin'],
                showInSidebar: true,
                icon: 'Radio',
                get tint() { return TINTS.sky; },
            },
            {
                id: 13,
                title: 'Purchases Returns',
                route: '/purchasesReturns?tab=purchasesReturns',
                allowedRoles: ['Admin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin'],
                showInSidebar: true,
                icon: 'PackageX',
                get tint() { return TINTS.sky; },
            },
            {
                id: 14,
                title: 'Sales Returns',
                route: '/salesReturns?tab=salesReturns',
                allowedRoles: ['Admin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin'],
                showInSidebar: true,
                icon: 'RotateCcw',
                get tint() { return TINTS.sky; },
            },
            {
                id: 15,
                title: 'Stock Adjustments',
                route: '/stockAdjustments?tab=stockAdjustments',
                allowedRoles: ['Admin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin'],
                showInSidebar: true,
                icon: 'Sliders',
                get tint() { return TINTS.sky; },
            },
            {
                id: 16,
                // Prescriptions sent to this pharmacy by many users (uploaded
                // to it, or forwarded for quotation). The user's own
                // prescriptions stay at /userPrescriptions.
                title: 'Pharmacy Prescriptions',
                entityTypes: ['PharmaceuticalRetailer', 'Dispensary', 'AgrovetRetailer'],
                titleFor: { AgrovetRetailer: 'Vet Prescriptions' },
                route: '/entityPrescriptions?tab=entityPrescriptions',
                allowedRoles: ['Admin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin', ...PHARMACY_RX_ROLES],
                showInSidebar: true,
                icon: 'ClipboardPlus',
                get tint() { return TINTS.sky; },
            },
            {
                id: 17,
                // Pharmacy counter: photograph a paper prescription, find / create the patient,
                // the AI drafts it, a pharmacist approves (components/retailers/retailerPrescriptions/ScanPrescription).
                // Pharmacists / pharmaceutical technologists only — the screen checks with the server.
                title: 'Scan prescription',
                entityTypes: ['PharmaceuticalRetailer'],
                route: '/scanPrescription',
                allowedRoles: ['Admin', 'PharmaceuticalRetailerSuperAdmin', ...PHARMACY_RX_ROLES],
                showInSidebar: true,
                icon: 'ScanLine',
                get tint() { return TINTS.sky; },
            },
        ],
    },
    {
        id: 14,
        title: 'Retailer Reports',
        entityTypes: RETAIL_SHOPS,
        titleFor: Object.fromEntries(RETAIL_SHOPS.map((t) => [t, tx("{value} Reports", { value: SHOP_NAMES[t] })])),
        route: '/retailerReports?tab=retailerReports',
        allowedRoles: ['Admin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin'],
        showInSidebar: true,
        icon: 'BarChart3',
        get tint() { return TINTS.violet; },
        subRoutes: [
            {
                id: 1,
                title: 'Sales Reports',
                route: '/reports/dailySales',
                allowedRoles: ['Admin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin'],
                showInSidebar: true,
                icon: 'LineChart',
                get tint() { return TINTS.violet; },
            },
            {
                id: 2,
                title: 'Profit & Loss Reports',
                route: '/reports/profitAndLoss',
                allowedRoles: ['Admin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin'],
                showInSidebar: true,
                icon: 'CircleDollarSign',
                get tint() { return TINTS.violet; },
            },
            {
                id: 3,
                title: 'Expiries Reports',
                // Clothes don't expire: not for boutiques.
                entityTypes: ['GeneralRetailer', 'PharmaceuticalRetailer', 'AgrovetRetailer', 'Grocery', 'Dispensary'],
                route: '/reports/expiries',
                allowedRoles: ['Admin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin'],
                showInSidebar: true,
                icon: 'CalendarX',
                get tint() { return TINTS.violet; },
            },
            {
                id: 4,
                title: 'Stock Reports',
                route: '/reports/stock',
                allowedRoles: ['Admin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin'],
                showInSidebar: true,
                icon: 'Package2',
                get tint() { return TINTS.violet; },
            },
            {
                id: 5,
                title: 'Low Stock Reports',
                route: '/reports/lowStock',
                allowedRoles: ['Admin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin'],
                showInSidebar: true,
                icon: 'AlertCircle',
                get tint() { return TINTS.violet; },
            },
            {
                id: 6,
                title: 'Product Movement Reports',
                route: '/reports/productMovement',
                allowedRoles: ['Admin', 'GeneralRetailerSuperAdmin', 'AgrovetRetailerSuperAdmin', 'BoutiqueSuperAdmin', 'GrocerySuperAdmin', 'PharmaceuticalRetailerSuperAdmin', 'DispensarySuperAdmin'],
                showInSidebar: true,
                icon: 'ArrowLeftRight',
                get tint() { return TINTS.violet; },
            },
        ],
    },
];

export const checkAccessPermission = (
    currentUserRole: string,
    routeAllowedRoles: string[],
): boolean => routeAllowedRoles.includes('Anyone') || routeAllowedRoles.includes(currentUserRole);
/** The signed-in business's type, or '' for platform sessions (WAZIPOS / Default / none). */
export function businessTypeOf(user: any): string {
    const type = String(user?.entity_type || '');
    if (!type || type.toLowerCase() === 'default' || String(user?.entity_title || '').toUpperCase() === 'WAZIPOS') return '';
    return type;
}

/** Entries for one business type show only in a business of that type ('' = platform session: none). */
const forType = (item: SidebarRoute, type: string) => !item.entityTypes || item.entityTypes.includes(type);

/* Menu order: A to Z by the title shown (after titleFor), sections and their items alike.
   "Dashboard" stays on top and "Hide this menu" (an action, not a page) at the bottom.
   Sorted here, not by id, so a business type's own titles (Retailers -> Agrovet) land in
   their right place; ids are only keys. */
const PIN_FIRST = new Set(['Dashboard']);
const PIN_LAST = new Set(['Hide this menu']);
const rank = (title: string) => (PIN_FIRST.has(title) ? 0 : PIN_LAST.has(title) ? 2 : 1);
const byTitle = (a: SidebarRoute, b: SidebarRoute) =>
    rank(a.title) - rank(b.title) || a.title.localeCompare(b.title, undefined, { sensitivity: 'base', numeric: true });

export function alphabetical(items: SidebarRoute[]): SidebarRoute[] {
    return [...items].sort(byTitle).map((item) => (item.subRoutes ? { ...item, subRoutes: [...item.subRoutes].sort(byTitle) } : item));
}

/**
 * The menu for the business the person is signed in to (`type` from businessTypeOf): only
 * that business type's sections plus the shared ones, titles for this type applied
 * (Retailers -> Boutique), in A to Z order (alphabetical). A platform session ('') gets the
 * shared sections only. Roles are still checked by the caller.
 */
// REPLACED 2026-12-31 (sacco activities): earlier code, kept for reference
// export function menuForBusinessType(type: string, items: SidebarRoute[] = SIDEBAR_NAV_MANIFEST): SidebarRoute[] {
//             .filter((item) => forType(item, type))
//                     ?.filter((sub) => forType(sub, type))
// END REPLACED
// `does`: what the signed-in sacco does (saccoActivitiesOf); null shows everything.
export function menuForBusinessType(type: string, items: SidebarRoute[] = SIDEBAR_NAV_MANIFEST, does: SaccoActivity[] | null = null): SidebarRoute[] {
    return alphabetical(
        items
            .filter((item) => forType(item, type) && doesAny(does, item.saccoDoes))
            .map((item) => ({
                ...item,
                title: (type && item.titleFor?.[type]) || item.title,
                subRoutes: item.subRoutes
                    ?.filter((sub) => forType(sub, type) && doesAny(does, sub.saccoDoes))
                    .map((sub) => ({ ...sub, title: (type && sub.titleFor?.[type]) || sub.title })),
            })),
    );
}
