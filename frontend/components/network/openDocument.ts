// components/network/openDocument.ts
//
// Opens a super agent's private document (certificate / CR12). The backend serves it only to
// WaziPOS admins and the super agent's own admins (POST /network/document), so it is fetched with
// the sign-in token, then opened in a new tab (web) or handed to the share sheet (phones).

import client from '@/api/client';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function toBase64(buf: ArrayBuffer): string {
    const bytes = new Uint8Array(buf);
    let out = '';
    for (let i = 0; i < bytes.length; i += 3) {
        const a = bytes[i];
        const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
        const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
        const n = (a << 16) | (b << 8) | c;
        out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63];
        out += i + 1 < bytes.length ? B64[(n >> 6) & 63] : '=';
        out += i + 2 < bytes.length ? B64[n & 63] : '=';
    }
    return out;
}

const EXT: Record<string, string> = { 'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

/** Returns null when opened, or an error message. */
export async function openSuperAgentDocument(superAgent: string, doc: 'certificate' | 'cr12'): Promise<string | null> {
    const web = Platform.OS === 'web';
    const res: any = await client.post('/network/document', { super_agent: superAgent, doc }, { responseType: web ? 'blob' : 'arraybuffer' } as any);
    const type = String(res?.headers?.['content-type'] || '').split(';')[0];
    if (!res?.ok || type.includes('json')) {
        return 'Could not open the document (not attached, or you may not see it).';
    }
    if (web) {
        const url = URL.createObjectURL(res.data as Blob);
        window.open(url, '_blank');
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
        return null;
    }
    const uri = `${FileSystem.cacheDirectory}${doc}-${superAgent.slice(0, 8)}.${EXT[type] ?? 'bin'}`;
    await FileSystem.writeAsStringAsync(uri, toBase64(res.data as ArrayBuffer), { encoding: FileSystem.EncodingType.Base64 });
    if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(uri, { mimeType: type || undefined, dialogTitle: doc === 'cr12' ? 'CR12' : 'Certificate' });
        return null;
    }
    return 'This phone cannot open the file. Open it on the web instead.';
}
