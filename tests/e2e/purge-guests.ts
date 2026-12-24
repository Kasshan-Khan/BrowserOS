// Runs the clean-up of expired guest desktops now. Started by newer-features.cjs:
// tsx --conditions react-server purge-guests.ts
import '../../env';
import { deleteExpiredGuests } from '@/lib/auth/guests';

deleteExpiredGuests()
  .then((deleted) => { console.log(JSON.stringify({ deleted })); process.exit(0); })
  .catch((err) => { console.error(err); process.exit(1); });
