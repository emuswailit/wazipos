// utils/taxes.ts — WaziPOS is SILENT on taxes until the eTIMS integration (user rule, 2026-12-12).
//
// Every price a vendor sets is taken as inclusive of all taxes: product prices include VAT and
// service prices include withholding tax. While TAXES_ACTIVE is false the app shows no tax screens,
// tax menus, VAT lines, VAT classes, KRA PIN prompts or tax statements, and the backend
// (core/tax.py ACTIVE) adds, deducts and reminds about no tax. Turn both on together with eTIMS.

export const TAXES_ACTIVE = false;
