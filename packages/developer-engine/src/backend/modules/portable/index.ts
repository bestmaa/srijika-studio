export { parsePortableModule, type PortableModuleManifest } from './manifest.js';
export { planPortableModules, type PortableModulePlan } from './plan.js';
export { planFeatureExport, exportFeature, type FeatureSelection } from './feature/index.js';
export { packFeature } from './archive/pack.js';
export { planArchiveInstall, applyArchiveInstall, type ArchiveOptions } from './archive/install.js';
