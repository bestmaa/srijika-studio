import { useEffect } from 'react';

import { CodeFirstStudio } from '../components/code-first/CodeFirstStudio';
import { subscribeStudioBridgeStatus } from '../lib/studio-bridge';
import { AppearanceProvider } from './AppearanceProvider';

export function StudioApp() {
  useEffect(() => subscribeStudioBridgeStatus(() => undefined), []);

  return (
    <AppearanceProvider>
      <CodeFirstStudio />
    </AppearanceProvider>
  );
}
