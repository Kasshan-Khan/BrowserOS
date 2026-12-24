import { startProgram, type ProgramOptions, type RunningProgram } from './program';
import { filesOf, loadProject, saveResults, singleFileProject, type Project } from './project';

export interface FolderProgram {
  folderId: string | null;
  /** Inside the folder */
  entry: string;
  /** The code to run instead of what is saved in the file */
  code?: string;
  /** Used when only this file was shared, not its folder */
  file?: { id: string; name: string };
}

type Options = Omit<ProgramOptions, 'cwd' | 'files' | 'entry'>;

/**
 * Runs a program with the files of its folder and saves what it wrote. Ends
 * with its exit code; messages about files go to onOutput.
 */
export async function runInFolder(program: FolderProgram, options: Options, onStart: (running: RunningProgram) => void, signal?: AbortSignal): Promise<number> {
  let project: Project;
  let single = false;
  try {
    project = await loadProject(program.folderId);
  } catch (err) {
    if (!program.file || program.code === undefined || (err as { status?: number }).status !== 403) throw err;
    project = singleFileProject({ ...program.file, content: program.code });
    single = true;
  }
  if (signal?.aborted) return 130;
  if (project.truncated) options.onOutput('err', 'This folder has many files: the program only sees the first ones.\n');

  const files = filesOf(project);
  if (program.code !== undefined) files[program.entry] = program.code;
  else if (!(program.entry in files)) throw new Error(`${program.entry} is too large, or too deep in the folder, to run`);

  const running = startProgram({ ...options, entry: program.entry, cwd: project.cwd, files });
  const stop = () => running.stop();
  signal?.addEventListener('abort', stop);
  onStart(running);
  const result = await running.done;
  signal?.removeEventListener('abort', stop);
  for (const message of await saveResults(project, result, single)) options.onOutput('err', `${message}\n`);
  return result.code;
}
