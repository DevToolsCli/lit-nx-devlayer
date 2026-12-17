export const EXIT_OK = 0;
export const EXIT_ERROR = 1;
export const EXIT_USAGE = 2;

export class CliError extends Error {
  public readonly code: string;
  public readonly exitCode: number;
  public readonly details?: Record<string, unknown>;

  constructor(
    message: string,
    opts: { code?: string; exitCode?: number; details?: Record<string, unknown> } = {}
  ) {
    super(message);
    this.name = 'CliError';
    this.code = opts.code ?? 'CLI_ERROR';
    this.exitCode = opts.exitCode ?? EXIT_ERROR;
    this.details = opts.details;
  }
}

export interface ModulePrefixOption {
  key: string;
  prefix: string;
  label: string;
  description: string;
}

export type ComponentIdMode = 'always' | 'on-collision' | 'off';

export interface ComponentConfig {
  defaultDir: string;
  styleImportSuffix: string;
  idMode: ComponentIdMode;
  idLength: number;
}

export interface SkillsConfig {
  baseUrl: string;
  targetDir: string;
}

export interface LitNxConfig {
  scope: string;
  packagesDir: string;
  appsDir: string;
  viteTemplate: string;
  modulePrefixes: ModulePrefixOption[];
  component: ComponentConfig;
  skills: SkillsConfig;
  hierarchyIds: Record<string, string>;
}

export interface PartialLitNxConfig {
  scope?: string;
  packagesDir?: string;
  appsDir?: string;
  viteTemplate?: string;
  modulePrefixes?: ModulePrefixOption[];
  component?: Partial<ComponentConfig>;
  skills?: Partial<SkillsConfig>;
  hierarchyIds?: Record<string, string>;
}

export type ConfigSource = 'nx-lit.json' | 'package.json' | 'defaults';

export type PackageMode = 'internal' | 'external';
export type DetectedPackageMode = PackageMode | 'incongruent';

export interface WorkspacePackage {
  name: string;
  folderName: string;
  relativePath: string;
  absPath: string;
  description: string;
  mode: DetectedPackageMode;
  scripts: Record<string, string>;
  internalDeps: string[];
}

export interface WorkspaceContext {
  cwd: string;
  workspaceRoot: string | null;
  workspaceName: string | null;
  inWorkspace: boolean;
  currentPackage: WorkspacePackage | null;
  packages: WorkspacePackage[];
  config: LitNxConfig;
  configSource: ConfigSource;
  configPath: string | null;
}

export interface ScaffoldFileResult {
  relativePath: string;
  absPath: string;
  action: 'created' | 'updated' | 'skipped';
}
