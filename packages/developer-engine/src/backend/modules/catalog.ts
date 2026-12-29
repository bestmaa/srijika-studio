import { definition as m0 } from './auth.js';
import { definition as m1 } from './roles.js';
import { definition as m2 } from './audit.js';
import { definition as m3 } from './settings.js';
import { definition as m4 } from './file-upload.js';
import { definition as m5 } from './notifications.js';
import { definition as m6 } from './reporting.js';
import { definition as m7 } from './inventory.js';
import { definition as billing } from './billing.js';
import { definition as payroll } from './payroll.js';
import { payments, messaging, subscriptions } from './services/application.js';
import { leaderboard, rewards } from './services/game.js';
import { lobby } from './services/lobby.js';
export const catalog = [
  m0,
  m1,
  m2,
  m3,
  m4,
  m5,
  m6,
  m7,
  billing,
  payroll,
  payments,
  messaging,
  subscriptions,
  leaderboard,
  rewards,
  lobby,
] as const;
