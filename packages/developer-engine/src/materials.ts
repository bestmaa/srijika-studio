import { digest } from './backend/impact.js';
import { materialAssets, savings } from './material-assets.js';
import {
  type MaterialDiagnostic,
  type MaterialOptions,
  type ShaderValidator,
} from './material-model.js';
export { verifiedAssetCopy, type MaterialSuggestion } from './material-assets.js';
export {
  materialSchema,
  type MaterialSettings,
  type MaterialOptions,
  type MaterialDiagnostic,
  type ShaderValidator,
} from './material-model.js';

async function checkShader(
  validator: ShaderValidator,
  input: Parameters<ShaderValidator['validate']>[0],
  deadline: number,
) {
  const remaining = Math.min(1000, Math.floor(deadline - performance.now()));
  if (remaining <= 0) return;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<undefined>((resolve) => {
      timer = setTimeout(() => resolve(undefined), remaining);
    });
    const response = await Promise.race([
      validator.validate(structuredClone(input), controller.signal),
      timeout,
    ]);
    if (!response || typeof response.valid !== 'boolean') return;
    const line = response.line ?? 1;
    if (!Number.isSafeInteger(line) || line < 1 || line > input.source.split('\n').length) return;
    return { line, valid: response.valid };
  } catch {
    return;
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}
type Details = Pick<MaterialDiagnostic, 'input' | 'actual' | 'expected'>;
export async function validateMaterials(root: string, options: MaterialOptions = {}) {
  const state = await materialAssets(root);
  const { profile, assets, files, settings, at, locations } = state;
  const problems: MaterialDiagnostic[] = [];
  function report(
    code: string,
    id: string,
    at: { file: string; line: number },
    details: Details = {},
    severity: MaterialDiagnostic['severity'] = 'error',
  ) {
    if (problems.length >= 4096)
      throw new Error('Too many material diagnostics. Narrow the selected scene.');
    problems.push({ code, id, file: at.file, line: at.line, severity, ...details });
  }
  const locate = (id: string) => locations.get(id) ?? at('scene');
  for (const issue of profile.issues) {
    if (issue.code === 'missing-file' && issue.target === assets.get(issue.id)?.file) continue;
    report(
      'scene-' + issue.code,
      issue.id,
      issue,
      {},
      issue.code === 'runtime' || issue.code === 'unsupported-gltf' ? 'unavailable' : 'error',
    );
  }
  for (const [key, item] of assets) {
    const file = item.file;
    const actual = file && files.get(file)?.data.byteLength;
    if (actual === undefined && file) {
      const code =
        item.kind === 'shader'
          ? 'missing-shader'
          : item.kind === 'texture'
            ? 'missing-texture'
            : 'missing-file';
      report(code, key, locate(key));
    }
    if (
      typeof actual === 'number' &&
      settings.maxAssetBytes !== undefined &&
      actual > settings.maxAssetBytes
    )
      report('asset-budget', key, locate(key), { expected: settings.maxAssetBytes, actual });
    if (item.kind === 'material' && !settings.materials.some((m) => m.id === item.id))
      report('material-metadata', key, locate(key), {}, 'unavailable');
  }
  if (settings.maxTotalBytes !== undefined && state.bytes > settings.maxTotalBytes)
    report('scene-budget', profile.id, at('maxTotalBytes'), {
      expected: settings.maxTotalBytes,
      actual: state.bytes,
    });
  for (const [index, texture] of (settings.textures ?? []).entries()) {
    const id = 'texture/' + texture.id,
      asset = assets.get(id);
    const here = at('textures', index, 'id');
    const actual = asset?.file ? files.get(asset.file)?.data.byteLength : undefined;
    const expected = texture.width * texture.height * 4;
    if (!asset) report('missing-texture', id, here);
    else if (actual !== undefined && actual !== expected)
      report('texture-size', id, here, { expected, actual });
  }
  const used = new Set<string>();
  for (const [index, material] of settings.materials.entries()) {
    const id = 'material/' + material.id,
      asset = assets.get(id);
    const here = (...fields: (string | number)[]) => at('materials', index, ...fields);
    if (!asset) report('missing-material', id, here('id'));
    const shader = assets.get('shader/' + material.shader);
    const metadata = settings.shaders.find((s) => s.id === material.shader);
    const variant = metadata?.variants.find((v) => v.id === material.variant);
    if (!shader) report('invalid-shader', id, here('shader'), { input: material.shader });
    else if (!metadata)
      report('shader-metadata', id, here('shader'), { input: material.shader }, 'unavailable');
    else if (!variant)
      report('unsupported-variant', id, here('variant'), { input: material.variant });
    if (
      asset?.refs.some((r) => r.kind === 'shader') &&
      !asset.refs.some((r) => r.kind === 'shader' && r.id === material.shader)
    )
      report('shader-reference', id, here('shader'), { input: material.shader });
    if (shader && variant) used.add(material.shader + '/' + material.variant);
    for (const spec of variant?.inputs ?? []) {
      if (!spec.optional && !material.inputs.some((i) => i.name === spec.name))
        report('missing-input', id, here('inputs'), { input: spec.name, expected: spec.type });
    }
    for (const [i, input] of material.inputs.entries()) {
      const where = here('inputs', i, 'name');
      const expected = variant?.inputs.find((spec) => spec.name === input.name);
      const detail = { input: input.name };
      if (variant && !expected) report('unknown-input', id, where, detail);
      if (expected && expected.type !== input.type)
        report('input-type', id, where, { ...detail, expected: expected.type, actual: input.type });
      if (!input.type.startsWith('texture')) {
        if (input.texture) report('unexpected-texture', id, where, detail);
        continue;
      }
      const texture = input.texture && assets.get('texture/' + input.texture);
      if (!texture) report('missing-texture', id, where, detail);
      else if (!texture.file) report('texture-unavailable', id, where, detail, 'unavailable');
      if (
        input.texture &&
        asset?.refs.some((r) => r.kind === 'texture') &&
        !asset.refs.some((r) => r.kind === 'texture' && r.id === input.texture)
      )
        report('texture-reference', id, where, detail);
    }
  }
  const deadline = performance.now() + 5000;
  const validator = options.validator;
  if (validator && (!/^[\w.-]{1,64}$/.test(validator.version) || !state.allows(validator.version)))
    throw new Error('Invalid validator identity.');
  let checked = 0;
  for (const [index, shader] of settings.shaders.entries()) {
    const key = 'shader/' + shader.id,
      asset = assets.get(key);
    const file = asset?.file,
      where = at('shaders', index, 'id');
    if (!asset) {
      report('invalid-shader', key, where);
      continue;
    }
    if (file && !files.has(file)) continue;
    if (file && shader.sourceSha256 && files.get(file)?.hash !== shader.sourceSha256) {
      report('stale-shader', key, where);
      continue;
    }
    const supported = validator?.language === shader.language ? validator : undefined;
    const source = file && supported ? state.shaderSource(file) : undefined;
    for (const [i, variant] of shader.variants.entries()) {
      const id = shader.id + '/' + variant.id;
      if (!used.has(id)) continue;
      const location = at('shaders', index, 'variants', i, 'id');
      let blocked = false;
      for (const e of variant.extensions ?? []) {
        if (supported?.extensions?.includes(e.id)) continue;
        report(
          'extension-unavailable',
          id,
          location,
          { input: e.id },
          e.required ? 'unavailable' : 'info',
        );
        blocked ||= e.required;
      }
      if (blocked) continue;
      if (!supported || !source || !file) {
        report(
          !supported ? 'validator-unavailable' : 'shader-unavailable',
          id,
          location,
          {},
          'unavailable',
        );
        continue;
      }
      const result = await checkShader(supported, { source, variant, shader: shader.id }, deadline);
      if (!result) {
        report('validator-unavailable', id, location, {}, 'unavailable');
        continue;
      }
      checked++;
      if (!result.valid) report('invalid-shader-source', id, { file, line: result.line });
    }
  }
  const extra =
    options.suggestions === true ? savings(state) : { suggestions: [], potentialBytes: 0 };
  const complete = !problems.some((p) => p.severity === 'unavailable');
  const passed = complete && !problems.some((p) => p.severity === 'error');
  const revision = digest(
    JSON.stringify([
      state.revision,
      validator?.version,
      validator?.language,
      checked,
      problems,
      extra,
    ]),
  );
  return {
    version: 1 as const,
    scene: profile.id,
    revision,
    complete,
    passed,
    checked,
    assets: files.size,
    bytes: state.bytes,
    diagnostics: problems,
    ...extra,
  };
}
