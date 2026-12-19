import { db, migrate } from '../db.ts';
import { seed } from './seed-lib.ts';
await migrate(db());
console.log('seeded', await seed(db()));
