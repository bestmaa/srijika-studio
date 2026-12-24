# Optional scene dependencies

Place `srijika.scene.json` in a project root to add entity and asset links to its impact graph. In a mixed workspace put it in the owning app. No renderer or project code runs. Ordinary browser validation continues to use its existing level and asset rules.

```sh
srijika scene schema --json
srijika scene inspect --project docs/scenes/local --json
srijika scene inspect --project docs/scenes/gltf --json
```

The [local declarations](scenes/local/srijika.scene.json) and [glTF adapter example](scenes/gltf/srijika.scene.json) describe a hall with two children sharing one panel, material and texture. The second uses [glTF metadata](scenes/gltf/courtyard.gltf). Both deliberately omit `tint.png` to demonstrate a missing dependency. Inspection returns the normalized profile and exits 1 with a `missing-file` issue. Copy either example into a scratch directory and add your own local `tint.png` there for a clean result. The examples illustrate dependency metadata only.

## Version 1

The [JSON Schema](scenes/scene-v1.schema.json) matches `scene schema`. A manifest requires `version: 1`, one stable scene `id`, an `entities` array and an `assets` array. Either array may be empty. Optional `gltf` adds declarations from one local JSON file.

- Use lowercase IDs starting with a letter and containing up to 64 letters, digits, underscores or hyphens. Keep entity IDs unique in the scene and asset IDs unique within their kind. Persist IDs across renames and reordering.
- An entity can specify a parent entity ID. Each entity or asset can reference assets through `refs` entries with `kind` and `id`. Supported kinds are `component`, `level`, `mesh`, `material`, `shader` and `texture`. A level can reference another level. Shared references resolve to one typed node.
- Use `owner` to identify the local source file responsible for an entity or asset. Asset `file` points to its local content. Inline declarations can omit it. Manifest paths use forward slashes relative to the project root.
- Set `runtime: true` for procedural content, dynamic lookups or generated variants. Declare known references alongside that flag. Inspection cannot discover runtime-only inputs, validate rendering or infer which branch will be loaded.

```json
{
  "version": 1,
  "id": "courtyard",
  "entities": [
    {
      "id": "lamp",
      "owner": "public/src/main.js",
      "refs": [{ "kind": "component", "id": "light" }]
    }
  ],
  "assets": [
    {
      "kind": "component",
      "id": "light",
      "runtime": true,
      "refs": [{ "kind": "shader", "id": "glow" }]
    },
    { "kind": "shader", "id": "glow", "file": "shaders/glow.glsl" }
  ]
}
```

Inspection returns stable IDs, normalized reference lists, a SHA-256 revision and issues. The revision covers declarations, referenced file contents, disclosure policy and diagnostics. Equivalent graphs from different source files can have different revisions. Each issue has a code, source ID, file, line and optional target. Fix missing references by correcting their kind and ID, or declare missing assets. Break cycles in the parent or asset hierarchy. Review procedural links locally.

## Graph lookup

The graph uses `scene/<scene>`, `scene/<scene>/entity/<id>` and `scene/<scene>/<kind>/<id>`. Owners point to declarations. Parents point to children. Consumers point to typed dependencies, and assets point to their files. Unknowns become uncertain nodes, so an unresolved target cannot establish complete verification. Use the existing context and workspace graph commands in a project with the appropriate marker.

```sh
srijika context scene/courtyard/shader/glow --project ./viewer --json
srijika workspace graph . --node viewer::scene/courtyard/shader/glow --json
```

## Import and safety limits

The glTF 2.0 adapter reads stable `name` fields on nodes, meshes, materials and textures. It follows child indices, mesh assignments, primitive materials, standard base color, metallic-roughness, normal, occlusion and emissive texture slots and local image URIs. One scene is supported. Unnamed records, ambiguous parents and duplicate identities are rejected. Image paths must stay inside the model directory. Indices with no target become issues.

Only dependency metadata is interpreted. GLB, remote and inline data URIs are unsupported. Buffer contents, animation, skinning, camera data and extension semantics are outside the adapter. Declared extensions or those extra data sets trigger an unresolved issue. Export explicit local references for procedural or engine-specific content. No image decoder, shader compiler or rendering validation is included.

Each JSON file is limited to 1 MiB, 16 nesting levels and 65,536 values. The combined profile allows up to 1024 entities, 1024 assets, 64 asset references per declaration, 4096 asset references and 4096 issues. glTF tables are limited to 1024 entries and meshes to 64 primitives. Local files are bounded to 16 MiB each and 64 MiB total, including JSON. Use simple relative paths up to 512 characters. Symlinks, hard links, parent traversal, hidden path components and paths withheld by disclosure policy are rejected.

## Reproduce the comparison

```sh
SRIJIKA_SCENE_BENCHMARK=1 pnpm exec vitest run tests/unit/scene-profile.unit.test.ts
```

Two independent fixture producers describe pairs of entities sharing meshes, one material and one texture. The test checks expected entity-to-mesh, mesh-to-material and material-to-texture links against actual impact graph edges. Each row records 11 subsequent scene loads on Linux with Node 24.19. Times include metadata parsing, file checks and hashing. The largest heap reading after a load includes the test process and any prior work. Garbage collection affects it. These figures exclude renderer and device memory.

| Format | Entities | Parsed assets | Links found / expected |   Median |      Max | Largest sampled heap |
| ------ | -------: | ------------: | ---------------------: | -------: | -------: | -------------------: |
| Local  |        8 |             6 |                13 / 13 |  4.93 ms | 10.26 ms |            79.73 MiB |
| glTF   |        8 |             6 |                13 / 13 |  5.86 ms |  6.54 ms |            74.78 MiB |
| Local  |      512 |           258 |              769 / 769 | 17.41 ms | 24.50 ms |           120.01 MiB |
| glTF   |      512 |           258 |              769 / 769 | 12.94 ms | 19.48 ms |           118.48 MiB |
