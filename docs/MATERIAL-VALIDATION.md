# Material and asset checks

Add `srijika.materials.json` beside the [scene profile](SCENE-PROFILE.md) to opt in. The ordinary scene inspection and browser checks remain unchanged. Use stable IDs from the scene. No renderer or graphics device is required.

```sh
srijika scene material-schema --json
srijika scene materials --project . --json
srijika scene materials --project . --suggestions --json
```

A scene with a `panel` material, `color` shader and `base` texture can declare the following contract.

```json
{
  "version": 1,
  "scene": "panel",
  "maxAssetBytes": 65536,
  "maxTotalBytes": 1048576,
  "shaders": [
    {
      "id": "color",
      "language": "wgsl",
      "variants": [
        {
          "id": "flat",
          "inputs": [
            { "name": "tint", "type": "vec4" },
            { "name": "map", "type": "texture2d" },
            { "name": "alpha", "type": "float", "optional": true }
          ],
          "extensions": [{ "id": "detail", "required": false }]
        }
      ]
    }
  ],
  "materials": [
    {
      "id": "panel",
      "shader": "color",
      "variant": "flat",
      "inputs": [
        { "name": "tint", "type": "vec4" },
        { "name": "map", "type": "texture2d", "texture": "base" }
      ]
    }
  ],
  "textures": [{ "id": "base", "format": "rgba8", "width": 64, "height": 64 }]
}
```

The optional raw texture declaration requires tightly packed RGBA8 bytes. Omit it for encoded files. The validator compares input names and types, checks required inputs and scene references, and counts each distinct local asset file once toward the scene budget. It checks dimensions against the byte length of declared raw textures. Shader metadata can include a lowercase `sourceSha256` to detect stale declarations. A mismatch requires refreshing the metadata before shader validation.

Inputs support `float`, `int`, `bool`, `vec2`, `vec3`, `vec4`, `mat3`, `mat4`, `texture2d` and `textureCube`. A texture input references a scene texture ID. The base checks cannot infer GPU layout, decode arbitrary textures, evaluate procedural assets or establish device support. Available metadata is checked independently of shader compilation.

## Interpreting results

Each diagnostic includes a code, severity, asset or variant ID, source file and one-based line. Input and budget errors include additional expected and actual values when known. An error rejects the result. An unavailable check makes the report incomplete. Informational notices such as an unsupported optional extension do not block a supported variant. A missing required extension prevents that variant from reaching the validator.

The CLI runs without a project shader compiler. It reports `validator-unavailable` for selected variants and returns exit code 1 for incomplete or failed checks. Exit code 0 requires a complete, passing result. Neither project JSON nor command-line text can select an executable.

## Trusted language validation

A host can supply an already authorized, local checker through the SDK. Example integration with a project checker that understands the selected variant follows.

```ts
import { validateMaterials, type ShaderValidator } from '@srijika/mcp-server';

async function inspect(root: string, validate: ShaderValidator['validate']) {
  return validateMaterials(root, {
    validator: { language: 'wgsl', version: 'local-v1', extensions: ['detail'], validate },
    suggestions: true,
  });
}
```

The callback receives `{ shader, source, variant }` and an abort signal. Compare the declared inputs with the actual shader and return `{ valid: true }` or `{ valid: false, line }`. Supply an accurate language, validator version and supported extensions. The host is responsible for isolating the checker and preventing unapproved filesystem or network access. The checker must yield and honor cancellation. The deadline is one second per variant and five seconds overall. Invalid replies, exceptions, timeout, missing source and withheld excerpts leave validation unavailable. Checker output and shader text stay out of the diagnostics.

The local manifest is limited to 256 KiB, 1024 materials, 128 shaders, 16 variants per shader, 256 total variants, 64 inputs per declaration and 16 extensions per variant. Selected shader source must be UTF-8 with at most 256 KiB and 16384 lines. Scene file limits and disclosure rules also apply.

## Reviewing smaller copies

Suggestions are off by default. With `--suggestions`, the report measures gzip transport compression for eligible local texture and mesh files and checks decompression byte for byte. Supported file extensions are `.rgba`, `.rgba8`, `.rgb`, `.png`, `.jpg`, `.jpeg`, `.webp`, `.ktx`, `.ktx2`, `.dds`, `.mesh`, `.glb`, `.bin` and `.obj`. Only declared raw `.rgba` or `.rgba8` data with fully opaque alpha qualifies for an RGB8 copy. Restoring every alpha byte must reconstruct the original. Confirm that the target renderer accepts three channels and the expected row stride. Gzip requires a compatible transport decoder.

After reviewing one row, call `verifiedAssetCopy(root, suggestion)` from `@srijika/mcp-server`. It reopens the current scene, checks the revision and both content hashes, repeats the round trip and returns separate bytes in memory. Save to a new file and verify it in the target runtime before changing references. Neither operation writes to the original. Alternative copies of a shared file contribute only the largest saving to `potentialBytes`.

## Reproducing the fixture

Run `SRIJIKA_MATERIAL_BENCHMARK=1 pnpm exec vitest run --project unit tests/unit/materials.unit.test.ts`. The published test creates a synthetic uniform texture and a two-asset scene with two IDs sharing the same texture. Its small test checker recognizes a fragment entry point. It is not a full shading language implementation.

A local Node 24 run took 17.0 ms for validation including suggestions and 104.4 ms across seven independent defect cases. It detected all seven, covering an input type mismatch, unsupported variant, invalid shader reference, incorrect raw dimensions, missing required input, budget overrun and missing texture file. The valid fixture had no errors.

| Representation          | Bytes | Saving |
| ----------------------- | ----: | -----: |
| Original RGBA8          | 16384 |      0 |
| Verified RGB8 copy      | 12288 |   4096 |
| Verified gzip transport |    51 |  16333 |

The two unique files totaled 16451 bytes. The intentionally uniform test texture compresses particularly well. Measure real assets separately.
