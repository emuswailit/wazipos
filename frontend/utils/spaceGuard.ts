// utils/spaceGuard.ts
//
// Offline queues live in the storage space of one person + business (utils/storageScope).
// The current business decides every role and permission on the server, so queued work
// may only be sent while that same space is open AND the session token is that space's.
// A business switch (or another person signing in) mid-upload must stop the run: the
// rest waits in its own space, and nothing is written into the new space's store.
//
//   const space = currentScope();          // at the start of a run ('' = signed out: send nothing)
//   if (!(await sessionStillOwns(space)))  // before each send
//   if (!stillIn(space))                   // before writing results back

import { storageService } from '@/hooks/storage';
import { jwtDecode } from 'jwt-decode';

import { currentScope, scopeOf } from './storageScope';

export function stillIn(space: string): boolean {
    return !!space && currentScope() === space;
}

export async function sessionStillOwns(space: string): Promise<boolean> {
    if (!stillIn(space)) return false;
    try {
        const token = await storageService.getToken();
        return !!token && scopeOf(jwtDecode(token)) === space;
    } catch {
        return false;
    }
}
