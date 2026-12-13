// components/wifi/WifiDevices.tsx
//
// WiFi → Smart TVs & devices. A Smart TV (TV box, console…) has no browser, so it
// can't open the hotspot login page. It is registered by its MAC address and the
// router logs it in by MAC once a package is paid for it (backend wifi/devices.py).
//
// Tabs: Devices (register, send an M-Pesa prompt, give free access, disconnect),
// Router setup (the MikroTik manual) and TV payments (how the money works).

import wifiApi, { DEVICE_KINDS, formatMac, isPrivateMac, lengthLabel, type WifiDevice, type WifiRouter, type WifiTariff } from '@/api/wifiApi';
import { CustomTextField } from '@/components/common/CustomTextField';
import { AdminBadgePill, AdminSheet, ChoiceChips, SearchField, SegmentedControl, SheetButton, StatChip, useListTokens } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Platform, ScrollView, Text, View } from 'react-native';
import { t as tx } from '@/utils/i18n';

type Seg = 'DEVICES' | 'SETUP' | 'PAYMENTS';

const ok = (res: any) => !!res?.ok && String(res?.data?.response_code ?? '0') === '0';
const err = (res: any, fallback: string) => {
    const e = res?.data?.errors;
    if (Array.isArray(e) && e.length) return e.join(' ');
    return res?.data?.response_message || res?.data?.detail || res?.problem || fallback;
};
const rowsOf = (res: any) => (Array.isArray(res?.data) ? res.data : res?.data?.results ?? []);
const kes = (v: unknown) => `KES ${Number(v || 0).toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
const until = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');

export default function WifiDevices() {
    const { theme } = useListTokens();
    const [seg, setSeg] = useState<Seg>('DEVICES');
    return (
        <View style={{ flex: 1, backgroundColor: theme.background }}>
            <View style={{ padding: 14, paddingBottom: 6, gap: 10, maxWidth: 980, width: '100%', alignSelf: 'center' }}>
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 22 }}>{tx('Smart TVs & devices')}</Text>
                <SegmentedControl<Seg>
                    variant="mobile"
                    value={seg}
                    onChange={setSeg}
                    options={[
                        { key: 'DEVICES', label: tx('Devices') },
                        { key: 'SETUP', label: tx('Router setup') },
                        { key: 'PAYMENTS', label: tx('TV payments') },
                    ]}
                />
            </View>
            {seg === 'DEVICES' ? <DevicesTab /> : seg === 'SETUP' ? <RouterManual /> : <PaymentsManual />}
        </View>
    );
}

/* ================================================================ devices */

function DevicesTab() {
    const { theme, border, cardShadow } = useListTokens();
    const [rows, setRows] = useState<WifiDevice[] | null>(null);
    const [routers, setRouters] = useState<WifiRouter[]>([]);
    const [tariffs, setTariffs] = useState<WifiTariff[]>([]);
    const [q, setQ] = useState('');
    const [error, setError] = useState<string | null>(null);
    const [edit, setEdit] = useState<WifiDevice | 'new' | null>(null);
    const [openId, setOpenId] = useState<string | null>(null);

    const load = useCallback(async () => {
        try {
            const [d, r, t]: any[] = await Promise.all([wifiApi.devices(), wifiApi.routers(), wifiApi.tariffs()]);
            if (ok(d)) {
                setRows(d.data.devices ?? []);
                setError(null);
            } else setError(err(d, tx("Could not load devices.")));
            setRouters(rowsOf(r));
            setTariffs(rowsOf(t).filter((x: WifiTariff) => x.is_active !== 'false'));
        } catch {
            setError(tx('Could not reach the server.'));
        }
    }, []);
    useFocusEffect(
        useCallback(() => {
            void load();
            const t = setInterval(load, 30000);
            return () => clearInterval(t);
        }, [load]),
    );
    const upsert = (d: WifiDevice) => setRows((p) => ((p ?? []).some((x) => x.id === d.id) ? (p ?? []).map((x) => (x.id === d.id ? d : x)) : [...(p ?? []), d]));
    const shown = useMemo(() => {
        const s = q.trim().toLowerCase();
        return (rows ?? []).filter((d) => !s || `${d.label} ${d.mac_address} ${d.customer_name ?? ''} ${d.customer_phone ?? ''}`.toLowerCase().includes(s));
    }, [rows, q]);
    const open = (rows ?? []).find((d) => d.id === openId) ?? null;
    const online = (rows ?? []).filter((d) => d.is_connected).length;

    return (
        <>
            <ScrollView contentContainerStyle={{ padding: 14, paddingTop: 6, gap: 10, maxWidth: 980, width: '100%', alignSelf: 'center' }}>
                <View className="flex-row flex-wrap items-center" style={{ gap: 8 }}>
                    <StatChip label={tx('Devices')} value={String(rows?.length ?? 0)} />
                    <StatChip label={tx('Online now')} value={String(online)} color={online ? '#10b981' : undefined} />
                    <View style={{ flex: 1 }} />
                    <SheetButton label={tx('Add a TV / device')} icon="add" onPress={() => setEdit('new')} />
                </View>
                <SearchField value={q} onChangeText={setQ} placeholder={tx('Search name, MAC, customer…')} variant="mobile" />
                {rows === null && !error ? <ActivityIndicator color={theme.primary} /> : null}
                {error ? <Text style={{ color: '#f43f5e', fontFamily: theme.font.medium }}>{error}</Text> : null}
                {rows && !rows.length ? (
                    <View className="rounded-2xl p-4" style={{ gap: 6, borderWidth: 1, borderColor: border, borderStyle: 'dashed' }}>
                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{tx('No TVs yet')}</Text>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13, lineHeight: 19 }}>
                            {tx('Add a TV here, or guests add their own from the hotspot page on their phone ("Connect a Smart TV"). Set the router up first — see Router setup.')}
                        </Text>
                    </View>
                ) : null}
                {shown.map((d) => {
                    const kind = DEVICE_KINDS.find((k) => k.value === d.kind);
                    return (
                        <Pressable key={d.id} onPress={() => setOpenId(d.id)} style={[{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 16, borderWidth: 1, borderColor: border, backgroundColor: theme.panel }, cardShadow]}>
                            <View style={{ width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: d.is_connected ? 'rgba(16,185,129,0.12)' : `${theme.primary}12` }}>
                                <Ionicons name={(kind?.icon as any) ?? 'tv-outline'} size={21} color={d.is_connected ? '#10b981' : theme.primary} />
                            </View>
                            <View style={{ flex: 1, gap: 2 }}>
                                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }} numberOfLines={1}>{d.label}</Text>
                                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }} numberOfLines={1}>
                                    {[d.mac_address, d.customer_name, d.router_title].filter(Boolean).join(' · ')}
                                </Text>
                            </View>
                            {d.is_connected ? (
                                <AdminBadgePill badge={{ label: tx('Online · until {until}', { until: until(d.online_until) }), tone: 'success' }} />
                            ) : (
                                <AdminBadgePill badge={{ label: tx('Offline'), tone: 'neutral' }} />
                            )}
                        </Pressable>
                    );
                })}
            </ScrollView>
            {edit ? <DeviceForm device={edit === 'new' ? null : edit} routers={routers} onClose={() => setEdit(null)} onSaved={(d) => (upsert(d), setEdit(null), setOpenId(d.id))} /> : null}
            {open ? (
                <DeviceSheet
                    device={open}
                    tariffs={tariffs}
                    onClose={() => setOpenId(null)}
                    onChanged={upsert}
                    onRemoved={() => (setRows((p) => (p ?? []).filter((x) => x.id !== open.id)), setOpenId(null))}
                    onEdit={() => (setEdit(open), setOpenId(null))}
                />
            ) : null}
        </>
    );
}

function DeviceForm({ device, routers, onClose, onSaved }: { device: WifiDevice | null; routers: WifiRouter[]; onClose: () => void; onSaved: (d: WifiDevice) => void }) {
    const { theme } = useListTokens();
    const [v, setV] = useState({
        label: device?.label ?? '',
        kind: device?.kind ?? 'SMART_TV',
        mac_address: device?.mac_address ?? '',
        router: device?.router ?? (routers.length === 1 ? routers[0].id : ''),
        customer_name: device?.customer_name ?? '',
        customer_phone: device?.customer_phone ?? '',
        notes: device?.notes ?? '',
    });
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const set = (k: keyof typeof v, x: string) => setV((p) => ({ ...p, [k]: x }));
    const mac = formatMac(v.mac_address);
    const save = async () => {
        setBusy(true);
        setError(null);
        try {
            const res: any = await wifiApi.saveDevice({ ...(device ? { id: device.id } : {}), ...v, mac_address: mac ?? v.mac_address });
            if (ok(res)) onSaved(res.data.device);
            else setError(err(res, 'Not saved.'));
        } catch {
            setError(tx('Could not reach the server.'));
        } finally {
            setBusy(false);
        }
    };
    return (
        <AdminSheet visible onClose={onClose} title={device ? tx('Edit device') : tx('Add a TV / device')} icon="tv-outline" width={540}>
            <View style={{ gap: 12 }}>
                <CustomTextField label={tx('Name')} required value={v.label} onChangeText={(t) => set('label', t)} placeholder={tx('e.g. Room 12 TV')} />
                <ChoiceChips<string> label={tx('What is it?')} options={DEVICE_KINDS.map((k) => ({ value: k.value, label: k.label }))} value={v.kind} onChange={(k) => set('kind', k)} />
                <CustomTextField
                    label={tx('WiFi MAC address')}
                    required
                    value={v.mac_address}
                    onChangeText={(t) => set('mac_address', t)}
                    placeholder="A4:5E:60:12:34:56"
                    autoCapitalize="characters"
                    hint={mac ? tx('Saved as {mac}', { mac }) : tx('On the TV: Settings → Network → About / Network status. Use the WiFi (wireless) MAC, not the cable one.')}
                />
                {mac && isPrivateMac(mac) ? (
                    <Text style={{ color: '#d97706', fontFamily: theme.font.semibold, fontSize: 12.5 }}>
                        {tx('This looks like a private (random) address. Turn off "Private / random MAC" on the TV for this WiFi, then read it again.')}
                    </Text>
                ) : null}
                {routers.length > 1 ? (
                    <ChoiceChips<string> label={tx('Hotspot (router)')} options={routers.map((r) => ({ value: r.id, label: r.title }))} value={v.router} onChange={(r) => set('router', r)} />
                ) : null}
                <View className="flex-row" style={{ gap: 10 }}>
                    <View style={{ flex: 1 }}>
                        <CustomTextField label={tx('Customer (optional)')} value={v.customer_name} onChangeText={(t) => set('customer_name', t)} />
                    </View>
                    <View style={{ flex: 1 }}>
                        <CustomTextField label={tx('Their phone (optional)')} value={v.customer_phone} onChangeText={(t) => set('customer_phone', t)} keyboardType="phone-pad" />
                    </View>
                </View>
                <CustomTextField label={tx('Notes (optional)')} value={v.notes} onChangeText={(t) => set('notes', t)} />
                {error ? <Text style={{ color: '#f43f5e', fontFamily: theme.font.medium, fontSize: 12.5 }}>{error}</Text> : null}
                <SheetButton label={tx('Save')} icon="checkmark" loading={busy} disabled={!mac || v.label.trim().length < 2} onPress={() => void save()} />
            </View>
        </AdminSheet>
    );
}

function DeviceSheet({ device: d, tariffs, onClose, onChanged, onRemoved, onEdit }: { device: WifiDevice; tariffs: WifiTariff[]; onClose: () => void; onChanged: (d: WifiDevice) => void; onRemoved: () => void; onEdit: () => void }) {
    const { theme, border } = useListTokens();
    const paid = tariffs.filter((t) => Number(t.price) > 0);
    const [mode, setMode] = useState<'CHARGE' | 'GRANT'>('CHARGE');
    const [tariff, setTariff] = useState<string>(paid[0]?.id ?? '');
    const [phone, setPhone] = useState(d.customer_phone ?? '');
    const [reason, setReason] = useState('');
    const [busy, setBusy] = useState<string | null>(null);
    const [msg, setMsg] = useState<{ text: string; good: boolean } | null>(null);
    const [waiting, setWaiting] = useState<string | null>(null);
    const timer = useRef<ReturnType<typeof setInterval> | null>(null);
    useEffect(() => () => {
        if (timer.current) clearInterval(timer.current);
    }, []);

    const run = async (key: string, fn: () => Promise<any>, good: string) => {
        setBusy(key);
        setMsg(null);
        try {
            const res: any = await fn();
            if (ok(res)) {
                if (res.data.device) onChanged(res.data.device);
                setMsg({ text: good, good: true });
                return res;
            }
            setMsg({ text: err(res, tx("That did not work.")), good: false });
        } catch {
            setMsg({ text: tx('Could not reach the server.'), good: false });
        } finally {
            setBusy(null);
        }
        return null;
    };

    const charge = async () => {
        const res = await run('charge', () => wifiApi.chargeDevice(d.id, tariff, phone.trim()), tx("Prompt sent. Waiting for the PIN…"));
        if (!res) return;
        const ref = res.data.payment.reference;
        setWaiting(ref);
        let tries = 0;
        timer.current = setInterval(async () => {
            tries += 1;
            const r: any = await wifiApi.refreshDevicePayment(ref).catch(() => null);
            const p = r?.data?.payment;
            if (p && p.status !== 'PENDING') {
                if (timer.current) clearInterval(timer.current);
                setWaiting(null);
                if (p.device) onChanged(p.device);
                setMsg(p.status === 'SUCCESS' ? { text: tx('Paid — the TV can join the WiFi now.'), good: true } : { text: tx('The payment did not go through.'), good: false });
            } else if (tries > 45) {
                if (timer.current) clearInterval(timer.current);
                setWaiting(null);
                setMsg({ text: tx('Still waiting. If they paid, the TV is let in automatically within a minute.'), good: false });
            }
        }, 4000);
    };

    return (
        <AdminSheet visible onClose={onClose} title={d.label} subtitle={`${d.mac_address} · ${d.kind_label}`} icon="tv-outline" width={560}>
            <View style={{ gap: 14 }}>
                <View className="flex-row flex-wrap" style={{ gap: 6 }}>
                    {d.is_connected ? <AdminBadgePill badge={{ label: tx('Online until {until}', { until: until(d.online_until) }), tone: 'success' }} /> : <AdminBadgePill badge={{ label: tx('Offline'), tone: 'neutral' }} />}
                    <AdminBadgePill badge={{ label: d.origin === 'SELF' ? tx('Added by the guest') : tx('Added in the app'), tone: 'neutral' }} />
                    {d.router_title ? <AdminBadgePill badge={{ label: d.router_title, tone: 'neutral', icon: 'wifi-outline' }} /> : null}
                </View>
                {d.customer_name || d.customer_phone ? (
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{[d.customer_name, d.customer_phone].filter(Boolean).join(' · ')}</Text>
                ) : null}
                {d.last_payment ? (
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}>
                        {tx('Last payment:')} {d.last_payment.tariff ?? tx('package')} · {kes(d.last_payment.amount)} · {d.last_payment.status.toLowerCase()} · {until(d.last_payment.created)}
                    </Text>
                ) : null}
                {d.notes ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}>{d.notes}</Text> : null}

                <View className="rounded-2xl p-3" style={{ gap: 10, borderWidth: 1, borderColor: border }}>
                    <SegmentedControl<'CHARGE' | 'GRANT'>
                        variant="mobile"
                        value={mode}
                        onChange={setMode}
                        options={[
                            { key: 'CHARGE', label: d.is_connected ? tx('Add time · M-Pesa') : tx('Sell a package') },
                            { key: 'GRANT', label: tx('Give free access') },
                        ]}
                    />
                    <ChoiceChips<string>
                        label={tx('Package')}
                        options={(mode === 'CHARGE' ? paid : tariffs).map((t) => ({ value: t.id, label: `${t.title} · ${lengthLabel(t)}${Number(t.price) > 0 ? ` · ${kes(t.price)}` : ''}` }))}
                        value={tariff}
                        onChange={setTariff}
                    />
                    {mode === 'CHARGE' ? (
                        waiting ? (
                            <View className="flex-row items-center" style={{ gap: 8 }}>
                                <ActivityIndicator color={theme.primary} />
                                <Text style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 13 }}>{tx('Waiting for the customer\'s PIN…')}</Text>
                            </View>
                        ) : (
                            <>
                                <CustomTextField label={tx('Customer\'s M-Pesa / Airtel number')} value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="0712345678" />
                                <SheetButton label={tx('Send payment prompt')} icon="phone-portrait-outline" disabled={!tariff || phone.replace(/\D/g, '').length < 9} loading={busy === 'charge'} onPress={() => void charge()} />
                            </>
                        )
                    ) : (
                        <>
                            <CustomTextField label={tx('Why is it free?')} value={reason} onChangeText={setReason} placeholder={tx('e.g. Included in room rate / our own TV')} />
                            <SheetButton
                                label={d.is_connected ? tx('Add free time') : tx('Give access')}
                                icon="gift-outline"
                                disabled={!tariff || reason.trim().length < 3}
                                loading={busy === 'grant'}
                                onPress={() => void run('grant', () => wifiApi.grantDevice(d.id, reason.trim(), tariff), tx("Done — the TV can join the WiFi now."))}
                            />
                        </>
                    )}
                </View>

                {msg ? <Text style={{ color: msg.good ? '#10b981' : '#f43f5e', fontFamily: theme.font.semibold, fontSize: 13 }}>{msg.text}</Text> : null}

                <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                    {d.is_connected ? (
                        <SheetButton label={tx('Disconnect')} icon="power-outline" variant="danger" loading={busy === 'off'} onPress={() => void run('off', () => wifiApi.disconnectDevice(d.id), tx("Disconnected. It drops off at the end of its current session (or remove it under Hotspot → Active on the router)."))} />
                    ) : (
                        <SheetButton
                            label={tx('Remove device')}
                            icon="trash-outline"
                            variant="danger"
                            loading={busy === 'rm'}
                            onPress={() =>
                                void (async () => {
                                    const res = await run('rm', () => wifiApi.removeDevice(d.id), 'Removed.');
                                    if (res) onRemoved();
                                })()
                            }
                        />
                    )}
                    <SheetButton label={tx('Edit')} icon="create-outline" variant="secondary" onPress={onEdit} />
                </View>
            </View>
        </AdminSheet>
    );
}

/* ================================================================ manuals */

function useManual() {
    const { theme, border } = useListTokens();
    const H = ({ children }: { children: React.ReactNode }) => <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 16.5, marginTop: 10 }}>{children}</Text>;
    const P = ({ children }: { children: React.ReactNode }) => <Text style={{ color: theme.text, fontFamily: theme.font.regular, fontSize: 14, lineHeight: 21 }}>{children}</Text>;
    const B = ({ children }: { children: React.ReactNode }) => <Text style={{ fontFamily: theme.font.bold }}>{children}</Text>;
    const Li = ({ n, children }: { n?: number | string; children: React.ReactNode }) => (
        <View className="flex-row" style={{ gap: 8 }}>
            <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 14, minWidth: 18 }}>{n ?? '•'}</Text>
            <Text className="flex-1" style={{ color: theme.text, fontFamily: theme.font.regular, fontSize: 14, lineHeight: 21 }}>{children}</Text>
        </View>
    );
    const Code = ({ children }: { children: string }) => (
        <View style={{ padding: 12, borderRadius: 12, backgroundColor: '#0b1220', borderWidth: 1, borderColor: border }}>
            <Text selectable style={{ color: '#d1fae5', fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace', fontSize: 12.5, lineHeight: 19 }}>{children}</Text>
        </View>
    );
    const Tip = ({ children, tone = 'info' }: { children: React.ReactNode; tone?: 'info' | 'warn' }) => (
        <View className="flex-row rounded-xl p-3" style={{ gap: 8, backgroundColor: tone === 'warn' ? 'rgba(217,119,6,0.10)' : `${theme.primary}10` }}>
            <Ionicons name={tone === 'warn' ? 'warning-outline' : 'information-circle-outline'} size={18} color={tone === 'warn' ? '#d97706' : theme.primary} />
            <Text className="flex-1" style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 13, lineHeight: 19 }}>{children}</Text>
        </View>
    );
    return { H, P, B, Li, Code, Tip };
}

function RouterManual() {
    const { H, P, B, Li, Code, Tip } = useManual();
    return (
        <ScrollView contentContainerStyle={{ padding: 14, paddingTop: 6, gap: 10, maxWidth: 860, width: '100%', alignSelf: 'center' }}>
            <H>{tx('How a TV gets online')}</H>
            <P>
                {tx('A phone opens the hotspot page and logs in after paying. A Smart TV can\'t — it has no browser for the page. So the router logs the TV in by its')} <B>{tx('MAC address')}</B>{' '}{tx('instead: when the TV joins the WiFi, the router asks the WaziPOS RADIUS server "may A4:5E:60:12:34:56 in?". The answer is yes once a package is paid for that MAC (or you gave it free access), until the package ends.')}
            </P>
            <Li n={1}>{tx('Guest pays for the TV (on their phone, or you send the prompt from this app).')}</Li>
            <Li n={2}>{tx('WaziPOS adds the TV\'s MAC to RADIUS with the package\'s end time.')}</Li>
            <Li n={3}>{tx('The TV joins the WiFi → the router tries MAC login → accepted → online, no page.')}</Li>
            <Li n={4}>{tx('The package ends → the router ends the session → the TV is offline until the next package.')}</Li>

            <H>{tx('Router: MikroTik (RouterOS 6.4x / 7)')}</H>
            <P>{tx('Your hotspot already uses WaziPOS RADIUS for phones. One change makes TVs work: let the hotspot try MAC login before showing the login page.')}</P>
            <Tip>{tx('Do this in Winbox → New Terminal (or SSH). Replace hsprof1 with your hotspot server profile (IP → Hotspot → Server Profiles).')}</Tip>
            <P>
                <B>{tx('1. RADIUS')}</B> {tx('— already there if phones work. Check it:')}
            </P>
            <Code>{`/radius print
# expected: service=hotspot  address=<WaziPOS RADIUS IP>  secret=<your secret>
# missing? add it (IP and secret from WaziPOS support):
/radius add service=hotspot address=<RADIUS_IP> secret=<SECRET> timeout=3s`}</Code>
            <P>
                <B>{tx('2. Turn on MAC login')}</B> {tx('on the hotspot profile (keep the login page methods too):')}
            </P>
            <Code>{`/ip hotspot profile set [find name=hsprof1] use-radius=yes \\
    login-by=mac,http-chap,http-pap,cookie \\
    mac-auth-mode=mac-as-username-and-password`}</Code>
            <P>
                {tx('Now every new device is first checked by MAC. Paid TVs (and phones with time left) go straight online; everyone else gets the normal login page — nothing changes for them.')}
            </P>
            <P>
                <B>{tx('3. Walled garden')}</B> {tx('— guests\' phones must reach the TV page (same server as the login page, so usually already allowed):')}
            </P>
            <Code>{`/ip hotspot walled-garden print
# needed: dst-host=api.wazipos.co.ke  (add if missing)
/ip hotspot walled-garden add dst-host=api.wazipos.co.ke comment="WaziPOS portal"`}</Code>
            <P>
                <B>{tx('4. Test')}</B> {tx('— pay for or give free access to a TV, turn its WiFi off and on, then:')}
            </P>
            <Code>{`/ip hotspot active print where login-by=mac
/log print where topics~"hotspot|radius"
/radius monitor 0`}</Code>
            <Tip>{tx('The TV shows in Active with login-by "mac" and user = its MAC. "RADIUS server not responding" in the log → check the RADIUS address, secret and that UDP 1812/1813 can leave the router.')}</Tip>

            <H>{tx('Disconnecting a TV now')}</H>
            <P>
                {tx('"Disconnect" in this app stops the TV logging in again. Its current session runs until the package\'s time is up. To cut it off immediately, also remove it on the router:')}
            </P>
            <Code>{`/ip hotspot active remove [find mac-address="A4:5E:60:12:34:56"]`}</Code>

            <H>{tx('Your own TVs, without WaziPOS (last resort)')}</H>
            <P>{tx('For a TV you never charge for and don\'t need to track (e.g. the reception TV), you can let it bypass the hotspot completely. WaziPOS won\'t see or time it:')}</P>
            <Code>{`/ip hotspot ip-binding add mac-address=A4:5E:60:12:34:56 type=bypassed comment="Reception TV"`}</Code>
            <Tip tone="warn">{tx('Prefer "Give free access" in this app: it\'s timed, recorded and can be switched off from your phone.')}</Tip>

            <H>{tx('Other routers')}</H>
            <P>
                {tx('It works on any hotspot controller that does')} <B>{tx('RADIUS MAC authentication')}</B> {tx('with the MAC as both username and password (format AA:BB:CC:DD:EE:FF or aa:bb:cc:dd:ee:ff — WaziPOS registers both). Routers without it (most home routers) can\'t charge TVs; use a MikroTik for the hotspot.')}
            </P>

            <H>{tx('When a TV won\'t connect')}</H>
            <Li>{tx('Wrong MAC: use the')} <B>{tx('WiFi / wireless')}</B> {tx('MAC, not the cable (Ethernet) one. Check it in the TV\'s network settings.')}</Li>
            <Li>{tx('Private / random MAC: newer Android TVs change it. Turn off "Private MAC" for this WiFi, then fix the MAC here (Edit).')}</Li>
            <Li>{tx('Router not set: login-by must include mac (step 2).')}</Li>
            <Li>{tx('Package ended or not paid yet: the device shows "Offline" here.')}</Li>
            <Li>{tx('The TV joined another WiFi network, or is on a band/SSID that isn\'t on the hotspot.')}</Li>
            <Li>{tx('Still stuck: turn the TV\'s WiFi off and on (it retries the login), then check the router log (step 4).')}</Li>
        </ScrollView>
    );
}

function PaymentsManual() {
    const { H, P, B, Li, Tip } = useManual();
    return (
        <ScrollView contentContainerStyle={{ padding: 14, paddingTop: 6, gap: 10, maxWidth: 860, width: '100%', alignSelf: 'center' }}>
            <H>{tx('How TV payments work')}</H>
            <P>
                {tx('A TV buys the')} <B>{tx('same packages')}</B> {tx('as phones (Packages screen), at the same prices. One package = one device. The money moves exactly like a phone package.')}
            </P>

            <H>{tx('1. The guest pays on their phone')}</H>
            <Li n={1}>{tx('On the hotspot login page they tap "Connect a Smart TV or other device".')}</Li>
            <Li n={2}>{tx('They type the TV\'s MAC (TV Settings → Network → About), pick a package and enter their M-Pesa / Airtel number.')}</Li>
            <Li n={3}>{tx('They get a PIN prompt. Once paid, the page says "your TV is allowed in" and they turn on the TV\'s WiFi.')}</Li>
            <P>{tx('The TV appears in Devices as "Added by the guest".')}</P>

            <H>{tx('2. You charge them from this app')}</H>
            <Li n={1}>{tx('Devices → the TV → Sell a package (or Add time · M-Pesa when it\'s online).')}</Li>
            <Li n={2}>{tx('Pick the package, enter the customer\'s number, Send payment prompt.')}</Li>
            <Li n={3}>{tx('They enter their PIN; the screen updates on its own and the TV can join.')}</Li>
            <Tip>{tx('Good for hotel guests or regulars: they pay from their room or home without opening any page.')}</Tip>

            <H>{tx('3. Free access')}</H>
            <P>
                {tx('For your own TVs, TVs included in a hotel room rate, staff… choose')} <B>{tx('Give free access')}</B>{tx(', a package (for how long) and a reason. No money moves; it\'s recorded in the device notes and the server log.')}
            </P>

            <H>{tx('Where the money goes')}</H>
            <Li n={1}>{tx('The customer\'s M-Pesa / Airtel payment lands in the WaziPOS collection account.')}</Li>
            <Li n={2}>{tx('WaziPOS confirms it (even if the customer closes the page) and lets the TV\'s MAC in.')}</Li>
            <Li n={3}>{tx('The full package price is paid out to your hotspot\'s payout account — the same as phone packages. You see it under Payments.')}</Li>

            <H>{tx('Renewing')}</H>
            <P>
                {tx('When the package ends the TV drops off. The guest pays again the same way (their TV is remembered — just enter the same MAC), or you send a new prompt. Buying while it\'s still online adds the new package from the time of payment.')}
            </P>

            <H>{tx('Problems')}</H>
            <Li>{tx('Paid but the TV won\'t connect: almost always the MAC. Edit the device with the right WiFi MAC, then Give free access for the time they paid for.')}</Li>
            <Li>{tx('Payment stuck on "waiting": WaziPOS keeps checking with the mobile money provider for a while; it connects the TV automatically when confirmed. Check Payments.')}</Li>
            <Li>{tx('Wrong package / refund: refunds are handled by WaziPOS support from the payment reference.')}</Li>
        </ScrollView>
    );
}
