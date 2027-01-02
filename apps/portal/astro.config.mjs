import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import { guideImages } from './scripts/guide-images.mjs';
import brand from './src/brand.json' with { type: 'json' };

export default defineConfig({
  site: 'https://srijika.com',
  integrations: [
    guideImages,
    starlight({
      title: 'Srijika Studio',
      description:
        'Product, authoring, architecture, and engineering documentation for Srijika Studio.',
      favicon: brand.icon,
      head: [
        { tag: 'link', attrs: { rel: 'apple-touch-icon', href: brand.touch } },
        { tag: 'meta', attrs: { name: 'robots', content: 'index, follow' } },
        {
          tag: 'meta',
          attrs: {
            property: 'og:image',
            content: brand.social,
          },
        },
        { tag: 'meta', attrs: { name: 'twitter:card', content: 'summary_large_image' } },
        {
          tag: 'meta',
          attrs: {
            name: 'twitter:image',
            content: brand.social,
          },
        },
      ],
      logo: {
        src: './src/assets/srijika-icon.png',
        alt: 'Srijika Studio',
      },
      customCss: ['./src/styles/docs.css'],
      components: {
        Banner: './src/components/DocsBanner.astro',
      },
      sidebar: [
        {
          label: 'Overview',
          items: [
            { label: 'Documentation', slug: 'docs' },
            { label: 'Product status', slug: 'docs/product-status' },
            { label: 'Plan, build, and verify a product', slug: 'docs/product-workflow' },
            { label: 'Check a build with Guard', slug: 'reference/guard' },
            { label: 'Upgrade a workspace', slug: 'docs/workspace-upgrade' },
            { label: 'Getting started', slug: 'docs/getting-started' },
            { label: 'Studio bridge and MCP', slug: 'docs/studio-bridge' },
            { label: 'Backend and databases', slug: 'docs/backend' },
            { label: 'Python backends', slug: 'docs/python' },
            { label: 'Review database setup', slug: 'docs/backend-setup' },
            { label: 'Typed API clients', slug: 'docs/typed-consumers' },
            { label: 'Service modules', slug: 'docs/modules' },
            { label: 'Project context', slug: 'docs/context' },
            { label: 'Using Srijika Studio', slug: 'docs/using-studio' },
            { label: 'CLI-first workflow', slug: 'docs/cli-runtime' },
            { label: 'Performance checks', slug: 'docs/performance' },
            { label: 'VS Code workflow', slug: 'docs/vscode' },
            { label: 'Browser apps and games', slug: 'docs/browser-games' },
            { label: 'React libraries', slug: 'docs/react-libraries' },
            { label: 'Code-first guide', slug: 'docs/code-first-plan' },
            { label: 'React Native + Expo', slug: 'docs/react-native' },
            { label: 'Monorepo workflow', slug: 'docs/monorepo' },
            { label: 'Adopt an existing Next.js app', slug: 'docs/next-adoption' },
            { label: 'React migration', slug: 'docs/react-migration' },
          ],
        },
        {
          label: 'Product model',
          items: [
            { label: 'Project anatomy', slug: 'docs/project-anatomy' },
            { label: 'Authoring model', slug: 'docs/authoring-model' },
            { label: 'Studio workflow', slug: 'docs/studio-workflow' },
          ],
        },
        {
          label: 'Engineering',
          items: [
            { label: 'Architecture', slug: 'docs/architecture' },
            { label: 'Quality contract', slug: 'docs/engineering-quality' },
            { label: 'Roadmap', slug: 'docs/roadmap' },
          ],
        },
        {
          label: 'Repository reference',
          items: [{ autogenerate: { directory: 'reference' } }],
        },
      ],
    }),
  ],
});
