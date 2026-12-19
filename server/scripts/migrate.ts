import { db, migrate } from '../db.ts';
await migrate(db());
console.log('migrations applied');
