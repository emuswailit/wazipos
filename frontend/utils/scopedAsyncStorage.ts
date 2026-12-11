// utils/scopedAsyncStorage.ts
//
// AsyncStorage for the signed-in person + business (utils/storageScope). The app
// imports this instead of '@react-native-async-storage/async-storage', so every key
// lands in the current person's own space. clear() clears that space only.

import RealAsyncStorage from '@react-native-async-storage/async-storage';

import { currentScope, scopedKey } from './storageScope';

const ScopedAsyncStorage = {
    getItem(key: string): Promise<string | null> {
        return RealAsyncStorage.getItem(scopedKey(key));
    },
    setItem(key: string, value: string): Promise<void> {
        return RealAsyncStorage.setItem(scopedKey(key), value);
    },
    removeItem(key: string): Promise<void> {
        return RealAsyncStorage.removeItem(scopedKey(key));
    },
    mergeItem(key: string, value: string): Promise<void> {
        return RealAsyncStorage.mergeItem(scopedKey(key), value);
    },
    /** Only the current person's space (signed out: the anonymous space). */
    async clear(): Promise<void> {
        const prefix = scopedKey('');
        const keys = (await RealAsyncStorage.getAllKeys()).filter((k) => k.startsWith(prefix));
        if (keys.length) await RealAsyncStorage.multiRemove(keys);
    },
    /** Keys of the current space, without the prefix. */
    async getAllKeys(): Promise<string[]> {
        const prefix = scopedKey('');
        return (await RealAsyncStorage.getAllKeys()).filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length));
    },
    currentScope,
};

export default ScopedAsyncStorage;
