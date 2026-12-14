import * as path from 'path';
import { existsSync } from 'fs';
import { pathToFileURL } from 'url';
import { app } from 'electron';

// Native dynamic import wrapper that TypeScript will NOT downlevel to require() in CommonJS builds.
export const nativeImport = new Function(
  'specifier',
  'return import(specifier);'
) as (specifier: string) => Promise<any>;

/**
 * Resolves a file inside node_modules across dev, compiled dist/, and packaged ASAR builds.
 */
export function resolveNodeModuleFile(relativeModulePath: string): string {
  const candidates: string[] = [];

  if (app && app.isPackaged) {
    candidates.push(
      path.join(process.resourcesPath, 'app.asar.unpacked', 'node_modules', relativeModulePath)
    );
  }

  if (app && typeof app.getAppPath === 'function') {
    candidates.push(path.join(app.getAppPath(), 'node_modules', relativeModulePath));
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
