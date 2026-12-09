import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

import { checkSrijikaArchitecture } from '../src/architecture.js';
import { synchronizeSrijikaNextTests } from '../src/testing.js';

it.each(['src/features', 'out/source/modules'])(
  'refreshes the Next contract, harness and spec after adopting a canonical slot under %s',
  async (featuresRoot) => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'srijika-adopted-slot-')));
    const feature = featuresRoot + '/onboarding';
    const slot = feature + '/slots/choice-chip';
    const ownerId = 'slot:onboarding/choice-chip';
    const tests = join(root, 'tests/srijika-next');
    const config = (adoptedOwners: string[]) =>
      writeFile(
        join(root, 'srijika.config.json'),
        JSON.stringify({
          sourceOfTruth: 'tsx',
          entry: feature + '/Onboarding.ui.tsx',
          architecture: { profile: 'feature-slot-part-v1', featuresRoot },
          adoption: {
            ownership: {
              version: 1,
              profile: 'brownfield-ownership-v1',
              managedRoots: [featuresRoot],
              include: [featuresRoot],
              adoptedOwners,
            },
          },
        }),
      );
    try {
      await mkdir(join(root, feature), { recursive: true });
      await writeFile(
        join(root, 'package.json'),
        JSON.stringify({
          name: 'onboarding',
          private: true,
          packageManager: 'npm@11.0.0',
          dependencies: { next: '16.2.12' },
          srijika: { sourceOfTruth: 'tsx' },
        }),
      );
      await writeFile(
        join(root, feature, 'Onboarding.ui.tsx'),
        'export function OnboardingUI() { return <main>Onboarding</main>; }\n',
      );
      await writeFile(
        join(root, feature, 'Onboarding.connector.tsx'),
        "import { OnboardingUI } from './Onboarding.ui';\nexport function OnboardingConnector() { return <OnboardingUI />; }\n",
      );
      await config([]);
      await synchronizeSrijikaNextTests({ project: root });
      expect(await readFile(join(tests, 'contract.generated.json'), 'utf8')).not.toContain(ownerId);

      await mkdir(join(root, slot), { recursive: true });
      await writeFile(
        join(root, slot, 'choiceChip.types.ts'),
        'export interface ChoiceChipProps { label: string }\n',
      );
      await writeFile(
        join(root, slot, 'ChoiceChip.ui.tsx'),
        "import type { ChoiceChipProps } from './choiceChip.types';\nexport function ChoiceChipUI(props: ChoiceChipProps) { return <button>{props.label}</button>; }\n",
      );
      await writeFile(
        join(root, slot, 'ChoiceChip.connector.tsx'),
        'import { ChoiceChipUI } from \'./ChoiceChip.ui\';\nexport function ChoiceChipConnector() { return <ChoiceChipUI label="Select" />; }\n',
      );
      await config([slot]);
      const checked = await checkSrijikaArchitecture(root);
      expect(checked.diagnostics).toEqual([]);
      expect(checked.adoption?.strictFiles).toContain(slot + '/ChoiceChip.ui.tsx');

      const synced = await synchronizeSrijikaNextTests({ project: root });
      expect(synced.contract.owners.map((o) => o.id)).toContain(ownerId);
      expect(await readFile(join(tests, 'contract.generated.json'), 'utf8')).toContain(ownerId);
      expect(await readFile(join(tests, 'harness/app/page.tsx'), 'utf8')).toContain(
        'ChoiceChipConnector',
      );
      expect(
        await readFile(join(tests, 'owners/slot--onboarding--choice-chip.spec.ts'), 'utf8'),
      ).toContain(ownerId);
      if (featuresRoot.startsWith('out/')) {
        await writeFile(join(root, 'out/srijika.config.json'), '{}');
        const nested = await synchronizeSrijikaNextTests({ project: root, dryRun: true });
        expect(nested.contract.owners.map((o) => o.id)).not.toContain(ownerId);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);
