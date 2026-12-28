import { VenueUI } from './Venue.ui';
import { useVenue } from './useVenue';

export function VenueConnector() {
  const props = useVenue();
  return <VenueUI {...props} />;
}
