import { once } from 'node:events';
import { createAccounts } from './accounts.mjs';
import { createCredentialStore } from './credentials.mjs';
import { createDispatcher } from './dispatch.mjs';
import { decodeRequests, encodeMessage } from './protocol.mjs';

const { SIWC_HOST_LAUNCHER: launcher, LOCALAPPDATA: localAppData } = process.env;
if (!launcher || !localAppData) process.exit(1);
const dispatch = createDispatcher(createAccounts(createCredentialStore(launcher, localAppData), launcher));

process.stdout.on('error', () => process.exit(0));
try {
  for await (const request of decodeRequests(process.stdin)) {
    dispatch(request).then(async response => {
      if (!process.stdout.write(encodeMessage(response))) await once(process.stdout, 'drain');
    }).catch(() => process.exit(1));
  }
} catch {
  process.exit(1);
}
process.exit(0);
