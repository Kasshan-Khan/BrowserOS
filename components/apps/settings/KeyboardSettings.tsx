const GROUPS: Array<{ title: string; keys: Array<[keys: string, what: string]> }> = [
  {
    title: 'Everywhere',
    keys: [
      ['Ctrl + Space', 'Search apps and files'],
      ['Alt + `', 'Switch between windows; keep Alt pressed'],
      ['Ctrl + Alt + ← →', 'Put the window on the left or right half'],
      ['Ctrl + Alt + ↑', 'Maximize the window'],
      ['Ctrl + Alt + ↓', 'Put the window back, then minimize it'],
      ['Ctrl + Alt + D', 'Show the desktop'],
      ['Ctrl + E', 'Open File Explorer'],
      ['Ctrl + ,', 'Open Settings'],
    ],
  },
  {
    title: 'File Explorer',
    keys: [
      ['Arrow keys', 'Select another file; with Shift, more of them'],
      ['Enter', 'Open'],
      ['Backspace', 'Go to the folder above'],
      ['F2', 'Rename'],
      ['Delete', 'Move to the Trash'],
      ['Ctrl + C, X, V', 'Copy, cut, paste'],
      ['Ctrl + A', 'Select everything'],
    ],
  },
  {
    title: 'Sheets',
    keys: [
      ['Enter, Tab', 'Keep what was typed; go down or right'],
      ['Ctrl + D', 'Copy the first selected row down'],
      ['Ctrl + Z, Y', 'Undo, redo'],
    ],
  },
];

export function KeyboardSettings() {
  return (
    <div className="space-y-6">
      <h2 className="text-lg font-semibold">Keyboard shortcuts</h2>
      <p className="text-xs" style={{ color: '#a6adc8' }}>On a Mac, use ⌘ instead of Ctrl.</p>
      {GROUPS.map((group) => (
        <section key={group.title}>
          <h3 className="text-sm font-medium mb-2" style={{ color: '#a6adc8' }}>{group.title}</h3>
          <dl className="rounded-xl divide-y divide-white/5" style={{ background: 'rgba(255,255,255,0.04)' }}>
            {group.keys.map(([keys, what]) => (
              <div key={keys} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-2 text-sm">
                <dt>{what}</dt>
                <dd><kbd className="px-2 py-0.5 rounded text-xs whitespace-nowrap" style={{ background: 'rgba(255,255,255,0.1)' }}>{keys}</kbd></dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
}
