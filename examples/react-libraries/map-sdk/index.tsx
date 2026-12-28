import { useEffect, useImperativeHandle, useState, type Ref } from 'react';

export interface MapHandle {
  changeFloor(floor: number): void;
}

interface MapProps {
  mapRef: Ref<MapHandle>;
  onReady: () => void;
  venue: string;
}

export function IndoorMap({ mapRef, onReady, venue }: MapProps) {
  const [floor, setFloor] = useState(1);
  useImperativeHandle(mapRef, () => ({ changeFloor: setFloor }), []);
  useEffect(onReady, [onReady]);
  return (
    <output>
      {venue} · Floor {floor}
    </output>
  );
}
