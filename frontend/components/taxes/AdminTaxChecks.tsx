// components/taxes/AdminTaxChecks.tsx — Admin → Tax checks (WaziPOS admins): /taxChecks
//
// Businesses that declared VAT registration or uploaded certificates wait here. An admin opens the
// KRA PIN certificate, confirms the VAT obligation and its start date (VERIFY: VAT starts on the
// business's sales) or rejects it with a reason the business sees; marks certificates checked; and
// sets up KRA eTIMS (mode, branch, device). api/taxesApi.ts; backend taxes/profiles.py.

import taxesApi, { errorOf, isOk, type TaxProfile } from '@/api/taxesApi';
import { useAlert } from '@/components/common/AlertProvider';
import { CustomTextField } from '@/components/common/CustomTextField';
import { DateField } from '@/components/common/DateField';
import { ChoiceChips, SheetButton } from '@/components/common/listScreen';
import { Banner, Body, Card, Muted, Page, Pill, Row, Tabs } from '@/components/network/kit';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { View } from 'react-native';
import { openPrivateFile } from './TaxDetails';
import { t } from '@/utils/i18n';

type Filter = 'WAITING' | 'VERIFIED' | 'REJECTED' | 'NOT_REGISTERED';
const day = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');

export default function AdminTaxChecks() {
    const alert = useAlert();
    const [filter, setFilter] = useState<Filter>('WAITING');
    const [q, setQ] = useState('');
    const [rows, setRows] = useState<TaxProfile[]>([]);
    const [open, setOpen] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [err, setErr] = useState<string | null>(null);

    const load = useCallback(async () => {
        setLoading(true);
        const res: any = await taxesApi.reviews({ filter, q: q.trim() || undefined });
        setLoading(false);
        if (isOk(res)) {
            setRows(res.data.profiles);
            setErr(null);
        } else setErr(errorOf(res, t("Could not load.")));
    }, [filter, q]);
    useFocusEffect(useCallback(() => void load(), [load]));

    const issue = async () => {
        const res: any = await taxesApi.issueInvoices(30);
        if (isOk(res)) {
            const n = Object.values(res.data.issued as Record<string, number>).reduce((a, b) => a + b, 0);
            alert(t('Done'), t('{n} tax invoices issued for sales paid in the last 30 days.', { n }), undefined, 'success');
        } else alert(t('Not done'), errorOf(res, t("Could not issue invoices.")));
    };

    const replace = (p: TaxProfile) => setRows((rs) => (filter === 'WAITING' && p.vat_status !== 'DECLARED' && p.documents_checked_at ? rs.filter((r) => r.entity !== p.entity) : rs.map((r) => (r.entity === p.entity ? p : r))));

    return (
        <Page
            title={t('Tax checks')}
            subtitle={t('VAT is charged on a business\'s sales only after you verify its VAT registration here, from the VAT obligation on its KRA PIN certificate.')}
            loading={loading}
            onRefresh={load}
        >
            <Tabs
                value={filter}
                onChange={(f) => {
                    setFilter(f);
                    setOpen(null);
                }}
                options={[
                    { key: 'WAITING', label: t('To check') },
                    { key: 'VERIFIED', label: 'VAT-registered' },
                    { key: 'REJECTED', label: t('Rejected') },
                    { key: 'NOT_REGISTERED', label: t('Not registered') },
                ]}
            />
            <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
                <View style={{ flexGrow: 1, minWidth: 220 }}>
                    <CustomTextField label={t('Search')} placeholder={t('Business name or KRA PIN')} value={q} onChangeText={setQ} onSubmitEditing={load} />
                </View>
                <SheetButton variant="secondary" icon="search" label={t('Search')} onPress={load} />
                <SheetButton variant="ghost" icon="receipt-outline" label={t('Issue missing invoices')} onPress={issue} />
            </View>
            {err ? <Banner tone="red">{err}</Banner> : null}
            <Card>
                {rows.map((p) => (
                    <View key={p.entity}>
                        <Row
                            title={`${p.entity_title} · ${p.entity_type}`}
                            sub={t('{value} · PIN {value2} · {vat_status_label}{value3}', { value: p.legal_form_label || t('Kind not given'), value2: p.kra_pin || t('none'), vat_status_label: p.vat_status_label, value3: p.vat_declared_at ? ` · declared ${day(p.vat_declared_at)}` : '' })}
                            right={<Pill status={p.vat_status === 'VERIFIED' ? 'ACTIVE' : p.vat_status === 'REJECTED' ? 'REJECTED' : 'PENDING'} label={p.vat_status_label} />}
                            onPress={() => setOpen(open === p.entity ? null : p.entity)}
                        />
                        {open === p.entity ? <Review profile={p} onSaved={replace} /> : null}
                    </View>
                ))}
                {!rows.length ? <Muted>{t('Nothing here.')}</Muted> : null}
            </Card>
        </Page>
    );
}

function Review({ profile, onSaved }: { profile: TaxProfile; onSaved: (p: TaxProfile) => void }) {
    const alert = useAlert();
    const [note, setNote] = useState('');
    const [from, setFrom] = useState(profile.vat_registered_from ?? '');
    const [busy, setBusy] = useState<string | null>(null);
    const [err, setErr] = useState<string | null>(null);
    const [mode, setMode] = useState(profile.etims_mode);
    const [branch, setBranch] = useState(profile.etims_branch_id || '00');
    const [serial, setSerial] = useState(profile.etims_device_serial || '');
    const [connected, setConnected] = useState<'no' | 'yes'>(profile.etims_connected ? 'yes' : 'no');

    const act = async (decision: 'VERIFY_VAT' | 'REJECT_VAT' | 'DOCUMENTS_OK') => {
        if (decision === 'REJECT_VAT' && !note.trim()) return setErr(t('Write why: the business sees it.'));
        setBusy(decision);
        setErr(null);
        const res: any = await taxesApi.review(profile.entity, decision, note.trim() || undefined, decision === 'VERIFY_VAT' ? from || undefined : undefined);
        setBusy(null);
        if (isOk(res)) {
            onSaved(res.data.profile);
            alert(t('Saved'), decision === 'VERIFY_VAT' ? t('VAT is now charged on its sales.') : t('Saved.'), undefined, 'success');
        } else setErr(errorOf(res, t("Could not save.")));
    };

    const etims = async () => {
        setBusy('etims');
        const res: any = await taxesApi.setEtims(profile.entity, { mode, branch_id: branch, device_serial: serial, connected: connected === 'yes' });
        setBusy(null);
        if (isOk(res)) onSaved(res.data.profile);
        else setErr(errorOf(res, t("Could not save.")));
    };

    return (
        <View style={{ gap: 10, paddingVertical: 10 }}>
            <Body>{t('Registration: {value} · KRA PIN: {value2}', { value: profile.registration_number || '—', value2: profile.kra_pin || '—' })}</Body>
            {profile.vat_registered_from ? <Body>{t('Says VAT-registered from {day}', { day: day(profile.vat_registered_from) })}</Body> : null}
            {profile.vat_check_note ? <Muted>{t('Last note: {vat_check_note}', { vat_check_note: profile.vat_check_note })}</Muted> : null}
            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                <SheetButton variant="secondary" icon="open-outline" label={profile.has_kra_pin_certificate ? t('KRA PIN certificate') : t('No PIN certificate')} disabled={!profile.kra_pin_certificate_url} onPress={() => openPrivateFile(profile.kra_pin_certificate_url)} />
                <SheetButton variant="secondary" icon="open-outline" label={profile.has_registration_certificate ? t('Registration certificate') : t('No registration certificate')} disabled={!profile.registration_certificate_url} onPress={() => openPrivateFile(profile.registration_certificate_url)} />
            </View>
            <Muted>{t('Check the PIN on the certificate matches, and for VAT that "Value Added Tax" is among its obligations with the date it started.')}</Muted>
            <DateField label={t('VAT registered from')} value={from} onChangeText={setFrom} />
            <CustomTextField label={t('Note (the business sees it when rejected)')} value={note} onChangeText={setNote} />
            {err ? <Banner tone="red">{err}</Banner> : null}
            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                <SheetButton icon="checkmark-circle-outline" label={t('Verify VAT')} loading={busy === 'VERIFY_VAT'} disabled={!profile.has_kra_pin_certificate} onPress={() => act('VERIFY_VAT')} />
                <SheetButton variant="danger" icon="close-circle-outline" label={t('Reject VAT')} loading={busy === 'REJECT_VAT'} onPress={() => act('REJECT_VAT')} />
                <SheetButton variant="secondary" icon="document-text-outline" label={t('Certificates checked')} loading={busy === 'DOCUMENTS_OK'} onPress={() => act('DOCUMENTS_OK')} />
            </View>

            <Body bold>{t('KRA eTIMS')}</Body>
            <ChoiceChips
                value={mode}
                onChange={setMode}
                options={[
                    { value: 'NONE', label: t('Not connected') },
                    { value: 'OSCU', label: t('OSCU (online)') },
                    { value: 'VSCU', label: t('VSCU (virtual)') },
                ]}
            />
            {mode !== 'NONE' ? (
                <View style={{ gap: 8 }}>
                    <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                        <View style={{ width: 120 }}>
                            <CustomTextField label={t('Branch id')} value={branch} onChangeText={setBranch} keyboardType="number-pad" maxLength={3} />
                        </View>
                        <View style={{ flexGrow: 1, minWidth: 180 }}>
                            <CustomTextField label={t('Device serial')} value={serial} onChangeText={setSerial} />
                        </View>
                    </View>
                    <ChoiceChips label={t('Connected and tested with KRA?')} value={connected} onChange={setConnected} options={[{ value: 'no', label: t('Not yet') }, { value: 'yes', label: t('Yes') }]} />
                </View>
            ) : null}
            <SheetButton variant="secondary" label={t('Save eTIMS set-up')} loading={busy === 'etims'} onPress={etims} />
        </View>
    );
}
