// components/taxes/SaleTax.tsx — the tax part of every receipt, invoice and bill.
//
//   <SaleTax kind order />   fetches POST /taxes/ GetReceiptTax: the seller's KRA PIN, VAT per rate
//                            (or "not VAT-registered"), and the tax invoice number once paid
//   <BillTaxNote tax />      the light block restaurant / bar / hotel / salon bills already carry
//                            (prices include VAT): one line, no extra request
// Backend taxes/invoices.py.

import taxesApi, { isOk, type BillTax, type ReceiptTax, type SaleKind } from '@/api/taxesApi';
import { useListTokens } from '@/components/common/listScreen';
import { Ionicons } from '@expo/vector-icons';
import { TAXES_ACTIVE } from '@/utils/taxes';
import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { t as tx } from '@/utils/i18n';

const kes = (v: string | number | null | undefined) => `KES ${Number(v || 0).toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function useSaleTax(kind: SaleKind, order?: string | null) {
    const [tax, setTax] = useState<ReceiptTax | null>(null);
    useEffect(() => {
        let live = true;
        setTax(null);
        if (!order || !TAXES_ACTIVE) return; // silent on taxes until eTIMS (utils/taxes.ts)
        (async () => {
            try {
                const res: any = await taxesApi.receiptTax(kind, order);
                if (live && isOk(res)) setTax(res.data.tax);
            } catch {
                /* the tax block is extra; the receipt still shows */
            }
        })();
        return () => {
            live = false;
        };
    }, [kind, order]);
    return tax;
}

/** HTML for printed invoices (invoiceHtml builders). */
export function saleTaxHtml(t: ReceiptTax | null | undefined, esc: (s: string) => string = (s) => s): string {
    if (!t || !TAXES_ACTIVE) return '';
    const rows: string[] = [];
    if (t.seller_kra_pin) rows.push(`<tr><td>Seller KRA PIN</td><td style="text-align:right">${esc(t.seller_kra_pin)}</td></tr>`);
    if (t.invoice_number) rows.push(`<tr><td>Tax invoice</td><td style="text-align:right">${esc(t.invoice_number)}</td></tr>`);
    if (t.buyer_kra_pin) rows.push(`<tr><td>Buyer KRA PIN</td><td style="text-align:right">${esc(t.buyer_kra_pin)}</td></tr>`);
    if (t.vat_registered) {
        t.by_code.forEach((c) =>
            rows.push(`<tr><td>${esc(c.code)} ${esc(c.label)}${Number(c.rate) ? ` ${Number(c.rate)}%` : ''}</td><td style="text-align:right">${kes(c.net)} + VAT ${kes(c.tax)}</td></tr>`),
        );
        rows.push(`<tr><td><b>${t.prices_include_vat ? tx("VAT included") : tx("Total VAT")}</b></td><td style="text-align:right"><b>${kes(t.tax_total)}</b></td></tr>`);
    } else {
        rows.push('<tr><td colspan="2">Seller not VAT-registered: no VAT charged.</td></tr>');
    }
    return `<table style="width:100%;border-collapse:collapse;margin-top:12px;font-size:12px">${rows.join('')}</table>`;
}

export default function SaleTax({ kind, order, tax: given }: { kind: SaleKind; order?: string | null; tax?: ReceiptTax | null }) {
    const fetched = useSaleTax(kind, given ? null : order);
    const t = given ?? fetched;
    const { theme, border } = useListTokens();
    if (!t || !TAXES_ACTIVE) return null;
    const line = (left: string, right: string, bold?: boolean) => (
        <View key={left} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
            <Text style={{ flex: 1, color: bold ? theme.text : theme.textDark, fontFamily: bold ? theme.font.bold : theme.font.regular, fontSize: 12.5 }}>{left}</Text>
            <Text style={{ color: theme.text, fontFamily: bold ? theme.font.bold : theme.font.medium, fontSize: 12.5 }}>{right}</Text>
        </View>
    );
    return (
        <View style={{ gap: 6, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: border }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Ionicons name="receipt-outline" size={15} color={theme.primary} />
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13 }}>{tx('Tax')}</Text>
            </View>
            {t.seller_kra_pin ? line(tx("Seller KRA PIN"), t.seller_kra_pin) : null}
            {t.invoice_number ? line(tx("Tax invoice"), t.invoice_number) : null}
            {t.buyer_kra_pin ? line(tx("Buyer KRA PIN"), t.buyer_kra_pin) : null}
            {t.vat_registered ? (
                <>
                    {t.by_code.map((c) => line(`${c.code} · ${c.label}${Number(c.rate) ? ` ${Number(c.rate)}%` : ''}`, `${kes(c.net)} + ${kes(c.tax)}`))}
                    {line(t.prices_include_vat ? tx("VAT included in the prices") : 'VAT', kes(t.tax_total), true)}
                </>
            ) : (
                <Text style={{ color: theme.textDark, fontFamily: theme.font.regular, fontSize: 12 }}>{t.status_line}</Text>
            )}
        </View>
    );
}

export function BillTaxNote({ tax }: { tax?: BillTax | null }) {
    const { theme } = useListTokens();
    if (!tax || !TAXES_ACTIVE) return null;
    const text = tax.vat_registered
        ? tx('Includes VAT {rate}%: {tax_total}{value}', { rate: Number(tax.rate), tax_total: kes(tax.tax_total), value: tax.seller_kra_pin ? ` · KRA PIN ${tax.seller_kra_pin}` : '' })
        : tx('No VAT: the seller is not VAT-registered{value}', { value: tax.seller_kra_pin ? ` · KRA PIN ${tax.seller_kra_pin}` : '' });
    return <Text style={{ color: theme.textDark, fontFamily: theme.font.regular, fontSize: 12 }}>{text}</Text>;
}
