import { readdir } from 'node:fs/promises';
import sharp from 'sharp';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * @typedef {{ properties?: Record<string, unknown> }} ImageElement
 * @typedef {{ setProperty(node: ImageElement, key: string, value: string | number): void }} Visitor
 */

// The asset pipeline already handles imported images. Supply dimensions and defer
// screenshots referenced by public path in the longer articles.
/** @type {import("astro").AstroIntegration} */
export const guideImages = {
  name: 'guide-images',
  hooks: {
    async 'astro:config:setup'({ config }) {
      const dir = fileURLToPath(config.publicDir);
      /** @type {Map<string, { width: number, height: number }>} */
      const sizes = new Map();
      for (const name of await readdir(dir)) {
        if (!/^[\w-]+\.(?:png|jpe?g|webp)$/u.test(name)) continue;
        const { width, height } = await sharp(join(dir, name)).metadata();
        sizes.set('/' + name, { width, height });
      }
      const { options } = config.markdown.processor;
      if (
        !options ||
        typeof options !== 'object' ||
        !('hastPlugins' in options) ||
        !Array.isArray(options.hastPlugins)
      ) {
        throw new Error('Guide images require a Markdown processor with HAST plugins.');
      }
      options.hastPlugins.push({
        name: 'guide-images',
        element: {
          filter: ['img'],
          /**
           * @param {ImageElement} node
           * @param {Visitor} ctx
           */
          visit(node, ctx) {
            const props = node.properties;
            const size = typeof props?.src === 'string' ? sizes.get(props.src) : undefined;
            if (!props || !size || props.loading || props.fetchPriority === 'high') return;
            if (!props.width && !props.height) {
              ctx.setProperty(node, 'width', size.width);
              ctx.setProperty(node, 'height', size.height);
            }
            ctx.setProperty(node, 'loading', 'lazy');
            if (!props.decoding) ctx.setProperty(node, 'decoding', 'async');
          },
        },
      });
    },
  },
};
