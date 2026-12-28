import { useCallback, useEffect, useRef, useState } from 'react';
import type { MapHandle } from '@example/venue-map';

export function useVenue() {
  const mapRef = useRef<MapHandle>(null);
  const [ready, setReady] = useState(false);
  const [upper, setUpper] = useState(false);
  const attach = useCallback((instance: MapHandle | null) => {
    mapRef.current = instance;
  }, []);
  const onReady = useCallback(() => setReady(true), []);
  const onFloor = useCallback((next: boolean) => {
    setUpper(next);
    mapRef.current?.changeFloor(next ? 2 : 1);
  }, []);

  useEffect(() => {
    const reset = () => onFloor(false);
    window.addEventListener('venue-reset', reset);
    return () => window.removeEventListener('venue-reset', reset);
  }, [onFloor]);

  return { attach, ready, upper, onReady, onFloor };
}
