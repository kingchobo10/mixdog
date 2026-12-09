// Type declarations for ../core/capability-manifest.js (MuseBot v2.1, F2).
// The JS core has no types of its own; this sibling .d.ts is what the
// desktop typecheck (tsconfig.web.json) resolves for the
// '../../../../core/capability-manifest.js' import. Keep it in sync with
// the JS exports: adding/removing an export here without changing the JS
// (or vice versa) breaks the build or the virtual-exec tests.

export type ManifestSeam = "agents" | "exec-route" | "provider-auth";
export type ManifestProtocol = "openai-chat" | "openai-responses" | "anthropic";
export type ToolMode = "full" | "readonly";
export type ManifestAuth = "key" | "none" | "env";

export interface ManifestProvider {
  id: string;
  protocol: ManifestProtocol;
  auth: ManifestAuth;
  baseUrlPresent: boolean;
}

export interface ManifestBoundary {
  toolMode: ToolMode | null;
  providerConfigPresent: boolean;
}

export interface CapabilityManifest {
  schemaVersion: number;
  emittedAt: string;
  seam: ManifestSeam;
  deviceId: string;
  capabilities: string[];
  providers: ManifestProvider[];
  roles: string[];
  boundary: ManifestBoundary;
  agents: string[];
}

export interface CreateManifestInput {
  seam: ManifestSeam;
  deviceId: string;
  capabilities?: string[];
  providers?: ManifestProvider[];
  roles?: string[];
  boundary: ManifestBoundary;
  agents?: string[];
  emittedAt?: string;
}

export interface EffectiveRoute {
  provider: string;
  model: string;
  protocol: ManifestProtocol;
  auth: ManifestAuth;
  baseUrlPresent?: boolean;
}

export const MANIFEST_SCHEMA_VERSION: number;
export const MANIFEST_SEAMS: readonly ManifestSeam[];
export const MANIFEST_PROTOCOLS: readonly ManifestProtocol[];
export const TOOL_MODES: readonly ToolMode[];
export const MANIFEST_AUTHS: readonly ManifestAuth[];
export const AGENT_PROVIDER_ENV_VARS: readonly string[];
export const SHIPPED_AGENT_ROLES: readonly string[];
export const MUSEBOT_CAPABILITIES: readonly string[];

export function agentsFromDirectoryListing(names: unknown): string[];
export function createManifest(args?: CreateManifestInput): CapabilityManifest;
export function validateManifest(manifest: unknown): { valid: boolean; errors: string[] };
export function emitManifestSnapshot(manifest: CapabilityManifest): CapabilityManifest;
export function manifestFromEffectiveRoute(args?: {
  deviceId: string;
  effectiveRoute: EffectiveRoute;
  roles?: string[];
  toolMode?: ToolMode | null;
  providerConfigPresent?: boolean;
  capabilities?: string[];
}): CapabilityManifest;
export function agentsSnapshotFromRegistry(args?: {
  deviceId: string;
  registryAgents: unknown;
  providers?: ManifestProvider[];
  capabilities?: string[];
}): CapabilityManifest;
