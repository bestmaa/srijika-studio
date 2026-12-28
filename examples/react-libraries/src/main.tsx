import { createRoot } from 'react-dom/client';
import { VenueConnector } from './features/venue/Venue.connector';

const root = createRoot(document.getElementById('root')!);
root.render(<VenueConnector />);
window.addEventListener('pagehide', () => root.unmount(), { once: true });
