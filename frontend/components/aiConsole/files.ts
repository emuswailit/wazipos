// components/aiConsole/files.ts — files the AI made in the console (charts, spreadsheets, documents).
// GET /ai-console/files/<id>/ needs the sign-in token, so they're fetched here, then shown inline
// (images), downloaded (web) or handed to the share sheet (phones).

import client from '@/api/client';
import type { ConsoleFile } from '@/api/aiConsoleApi';
import { toBase64 } from '@/components/network/openDocument';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';
import { t } from '@/utils/i18n';

const cacheUri: Record<string, string> = {};

async function fetchFile(f: ConsoleFile): Promise<{ data: any; type: string } | null> {
    const web = Platform.OS === 'web';
    const res: any = await client.get(`/ai-console/files/${f.id}/`, {}, { responseType: web ? 'blob' : 'arraybuffer', timeout: 120000 } as any);
    const type = String(res?.headers?.['content-type'] || '').split(';')[0];
    if (!res?.ok || type.includes('json')) return null;
    return { data: res.data, type: type || f.mime };
}

const safeName = (name: string) => name.replace(/[^\w.\- ]+/g, '_').slice(0, 120) || 'file';

/** A local URI to show an image the AI made (blob: on web, file:// on phones), cached per file. */
export async function imageUri(f: ConsoleFile): Promise<string | null> {
    if (cacheUri[f.id]) return cacheUri[f.id];
    const got = await fetchFile(f).catch(() => null);
    if (!got) return null;
    if (Platform.OS === 'web') {
        cacheUri[f.id] = URL.createObjectURL(got.data as Blob);
        return cacheUri[f.id];
    }
    const uri = `${FileSystem.cacheDirectory}aic-${f.id.slice(0, 8)}-${safeName(f.name)}`;
    await FileSystem.writeAsStringAsync(uri, toBase64(got.data as ArrayBuffer), { encoding: FileSystem.EncodingType.Base64 });
    cacheUri[f.id] = uri;
    return uri;
}

/** Download (web) or share (phones). Returns null when done, or an error message. */
export async function saveFile(f: ConsoleFile): Promise<string | null> {
    const got = await fetchFile(f).catch(() => null);
    if (!got) return t('Could not fetch the file. Try again.');
    if (Platform.OS === 'web') {
        const url = URL.createObjectURL(got.data as Blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = f.name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
        return null;
    }
    const uri = `${FileSystem.cacheDirectory}${safeName(f.name)}`;
    await FileSystem.writeAsStringAsync(uri, toBase64(got.data as ArrayBuffer), { encoding: FileSystem.EncodingType.Base64 });
    if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(uri, { mimeType: got.type || undefined, dialogTitle: f.name });
        return null;
    }
    return t('This phone cannot open the file. Open it on the web instead.');
}
