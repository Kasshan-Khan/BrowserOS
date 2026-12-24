import { transform } from 'sucrase';

export type Compiled = Record<string, { code: string } | { error: string }>;

/** Turns TypeScript and import statements into JavaScript the runner can use. Line numbers stay the same. */
export function compile(path: string, source: string): { code: string } | { error: string } {
  const isTypeScript = path.endsWith('.ts');
  // Only when needed: the result is in strict mode, which plain scripts are not
  const isModule = /^\s*(import|export)\b/m.test(source) || path.endsWith('.mjs');
  try {
    const { code } = transform(source, {
      transforms: [...(isTypeScript ? ['typescript' as const] : []), ...(isModule ? ['imports' as const] : [])],
      disableESTransforms: true,
      filePath: path,
    });
    return { code: isTypeScript || isModule ? code : source };
  } catch (err) {
    return { error: (err as Error).message.replace(/^Error transforming /, '').replace(/^SyntaxError: /, '') };
  }
}

export function compileAll(files: Record<string, string>): Compiled {
  const compiled: Compiled = {};
  for (const [path, source] of Object.entries(files)) {
    if (/\.([mc]?js|ts)$/i.test(path)) compiled[path] = compile(path, source);
  }
  return compiled;
}
