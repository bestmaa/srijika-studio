import { IndoorMap, type MapHandle } from '@example/venue-map';
import { MapPin } from 'lucide-react';
import * as Toggle from 'radix-ui/toggle';

interface VenueProps {
  attach: (instance: MapHandle | null) => void;
  onReady: () => void;
  onFloor: (upper: boolean) => void;
  ready: boolean;
  upper: boolean;
}

export function VenueUI(props: VenueProps) {
  return (
    <main>
      <h1>City gallery</h1>
      <IndoorMap mapRef={props.attach} venue="Gallery" onReady={props.onReady} />
      <Toggle.Root pressed={props.upper} onPressedChange={props.onFloor} data-ready={props.ready}>
        <MapPin size={16} aria-hidden="true" />
        Upper floor
      </Toggle.Root>
    </main>
  );
}
