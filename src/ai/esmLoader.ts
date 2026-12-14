import * as path from 'path';
import { existsSync } from 'fs';
import { pathToFileURL } from 'url';

// Native dynamic import wrapper that TypeScript will NOT downlevel to require() in CommonJS builds.
export const nativeImport = new Function(
  'specifier',
  'return import(specifier);'
) as (specifier: string) => Promise<any>;

function getElectronAppSafe(): { isPackaged?: boolean; getAppPath?: () => string } | null {
  try {
    // Only present in Electron main process; absent in utilityProcess or plain Node
    if (process.type === 'browser') {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      return require('electron')?.app ?? null;
    }
  } catch {
    // ignore outside Electron main
  }
  return null;
}

/**
 * Resolves a file inside node_modules across dev, compiled dist/, utilityProcess, and packaged ASAR builds.
 */
export function resolveNodeModuleFile(relativeModulePath: string): string {
  const candidates: string[] = [];
  const electronApp = getElectronAppSafe();
  const isPackaged =
    process.env.PEACHY_IS_PACKAGED === '1' || Boolean(electronApp?.isPackaged);
  const resourcesPath = process.env.PEACHY_RESOURCES_PATH || process.resourcesPath;
  const appPath = process.env.PEACHY_APP_PATH || electronApp?.getAppPath?.();

  if (isPackaged && resourcesPath) {
    candidates.push(
      path.join(resourcesPath, 'app.asar.unpacked', 'node_modules', relativeModulePath)
    );
  }

  if (appPath) {
    candidates.push(path.join(appPath, 'node_modules', relativeModulePath));
  }

  // dist/ai -> project root is two levels up
  candidates.push(path.join(__dirname, '..', '..', 'node_modules', relativeModulePath));
  candidates.push(path.join(process.cwd(), 'node_modules', relativeModulePath));

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }

  throw new Error(`Could not locate module file: ${relativeModulePath}`);
}

/**
 * Dynamically imports an ESM module file from node_modules using a file:// URL.
 */
export async function importESMFromNodeModules(relativeModulePath: string): Promise<any> {
  const fullPath = resolveNodeModuleFile(relativeModulePath);
  return nativeImport(pathToFileURL(fullPath).href);
}
