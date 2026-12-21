// Prints a new VAPID key pair for Web Push (npm run push:keys). Nothing is written to disk or sent anywhere.
import { generateVapidKeys } from '../services/webpush.ts';

const k = generateVapidKeys();
console.log(`VAPID_PUBLIC_KEY=${k.publicKey}\nVAPID_PRIVATE_KEY=${k.privateKey}\n
Add both to the server's environment (Render: Environment tab). Keep the private key secret and never commit it.
Use one pair for good: changing it disconnects every device that has turned notifications on.`);
