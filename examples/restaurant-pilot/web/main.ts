import { account, session } from './auth.js';
import { refresh } from './board.js';
import { element, run, type Station } from './view.js';

const login = element<HTMLFormElement>('login');
login.onsubmit = (event) => {
  event.preventDefault();
  const { username, password, station } = Object.fromEntries(new FormData(login));
  if (station !== 'Waiter' && station !== 'Kitchen' && station !== 'Cashier') return;
  run(async () => {
    await account('sign-in', { username, password });
    login.reset();
    sessionStorage.setItem('station', station);
    await refresh(station);
  });
};
element('exit').onclick = () =>
  run(async () => {
    await account('sign-out', {});
    sessionStorage.removeItem('station');
    session('');
  });
const station = sessionStorage.getItem('station') as Station | null;
if (station)
  run(async () => {
    session('');
    if (await account('me')) await refresh(station);
  });
else session('');
