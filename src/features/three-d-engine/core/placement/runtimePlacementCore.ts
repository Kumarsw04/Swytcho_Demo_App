import type {ApplianceCatalog, ApplianceInventory} from '../appliances/applianceCatalogCore';
import {planAppliancePlacement, type BuildingPlacementContext, type PlacementPlan} from './appliancePlacementCore';

export const RUNTIME_SOURCE_PREFIX = 'runtime-modelpack:';
export const MAX_RUNTIME_APPLIANCES = 12;
type ContextFile = Readonly<{
  hashes: Readonly<Record<string, string>>;
  context: BuildingPlacementContext;
}>;
export type RuntimePlacementRequest = Readonly<{
  modelId: string;
  modelPath: string;
  plan: PlacementPlan;
}>;

/**
 * Internal Android transport over the existing modelPath prop to avoid changing
 * Fabric codegen for this experiment. Native loader resolves the stable HTTPS
 * base first, then composes the static assets on its worker thread. The sidecar
 * context is generated from the exact base GLB, not positions chosen per user.
 */
export function createRuntimePlacementRequest(
  baseUrl: string,
  contextFile: ContextFile,
  catalog: ApplianceCatalog,
  inventory: ApplianceInventory,
  revision: number,
): RuntimePlacementRequest {
  if (!baseUrl.startsWith('https://') || !Number.isSafeInteger(revision) || revision < 0 ||
      inventory.appliances.length > MAX_RUNTIME_APPLIANCES) {
    throw new Error('Invalid runtime placement request');
  }
  const plan = planAppliancePlacement(contextFile.context, catalog, inventory);
  const modelId = plan.buildingModelId + '_runtime_' + revision;
  const assetIds = new Set(plan.placements.map(p => p.applianceId));
  const assets = catalog.appliances.filter(a => assetIds.has(a.id)).map(a => ({
    id: a.id,
    category: a.category,
    modelPackFile: a.modelPackFile,
    geometrySha256: a.geometrySha256,
    rootNodeName: a.rootNodeName,
  }));
  return {
    modelId, plan,
    modelPath: RUNTIME_SOURCE_PREFIX + JSON.stringify({
      schemaVersion: 1,
      baseUrl,
      baseModelId: plan.buildingModelId,
      modelId,
      hashes: contextFile.hashes,
      scale: 1 / plan.metersPerModelUnit,
      placements: plan.placements,
      assets,
    }),
  };
}
