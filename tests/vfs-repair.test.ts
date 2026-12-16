import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planRepair, restoredName, type RepairNode, type DeleteRecord } from '../lib/vfs/repair';

// In-memory file system that reproduces the old (pre-f5e1122) behaviour
class OldFs {
  nodes: RepairNode[] = [];
  deletes: DeleteRecord[] = [];
  private clock = Date.UTC(2026, 0, 1);

  add(owner: string, name: string, parent: RepairNode | null = null): RepairNode {
    const n: RepairNode = {
      id: `${owner}:${parent ? `${parent.name}/` : ''}${name}:${this.nodes.length}`,
      name, ownerId: owner, parentId: parent?.id ?? null,
      path: parent ? `${parent.path}/${name}` : `/${name}`,
      isDeleted: false, deletedAt: null,
    };
    this.nodes.push(n);
    return n;
  }

  /** Old deleteNode: the node plus every node, of any user, under its path. */
  delete(node: RepairNode, { audited = true } = {}) {
    const at = new Date((this.clock += 1000));
    for (const n of this.nodes) {
      if (n.id === node.id || n.path.startsWith(`${node.path}/`)) { n.isDeleted = true; n.deletedAt = at; }
    }
    if (audited) this.deletes.push({ nodeId: node.id });
  }

  /** Old renameNode: every live node, of any user, whose path starts with the old path. */
  rename(node: RepairNode, newName: string) {
    const oldPath = node.path;
    const newPath = `${oldPath.slice(0, oldPath.lastIndexOf('/'))}/${newName}`;
    for (const n of this.nodes) if (!n.isDeleted && n.path.startsWith(oldPath)) n.path = n.path.replace(oldPath, newPath);
    node.name = newName;
    node.path = newPath;
  }

  repair() {
    const plan = planRepair(this.nodes, this.deletes);
    const byId = new Map(this.nodes.map((n) => [n.id, n]));
    for (const r of plan.restore) {
      const n = byId.get(r.id)!;
      n.isDeleted = false; n.deletedAt = null;
      if (r.newName) n.name = r.newName;
    }
    for (const p of plan.paths) byId.get(p.id)!.path = p.to;
    return plan;
  }
}

const alive = (fs: OldFs, owner: string) =>
  fs.nodes.filter((n) => n.ownerId === owner && !n.isDeleted).map((n) => n.path).sort();

function home(fs: OldFs, owner: string) {
  const h = fs.add(owner, 'home');
  return { home: h, docs: fs.add(owner, 'Documents', h) };
}

test("restores another user's files deleted by a delete of the same path", () => {
  const fs = new OldFs();
  const a = home(fs, 'alice');
  const b = home(fs, 'bob');
  const aNotes = fs.add('alice', 'Notes', a.docs);
  fs.add('alice', 'a.txt', aNotes);
  const bNotes = fs.add('bob', 'Notes', b.docs);
  fs.add('bob', 'b.txt', bNotes);
  fs.add('bob', 'deep.txt', fs.add('bob', 'sub', bNotes));

  fs.delete(aNotes);
  assert.ok(!alive(fs, 'bob').includes('/home/Documents/Notes/b.txt'), 'the old bug deleted bob\'s file');

  const plan = fs.repair();
  assert.equal(plan.restore.length, 3); // b.txt, sub, deep.txt
  assert.deepEqual(alive(fs, 'bob'), ['/home', '/home/Documents', '/home/Documents/Notes', '/home/Documents/Notes/b.txt', '/home/Documents/Notes/sub', '/home/Documents/Notes/sub/deep.txt']);
  assert.deepEqual(alive(fs, 'alice'), ['/home', '/home/Documents'], "alice's own delete stays");
});

test('keeps files that their owner had deleted before', () => {
  const fs = new OldFs();
  const a = home(fs, 'alice');
  const b = home(fs, 'bob');
  const aNotes = fs.add('alice', 'Notes', a.docs);
  const bNotes = fs.add('bob', 'Notes', b.docs);
  const bOld = fs.add('bob', 'old', bNotes);
  fs.add('bob', 'inside-old.txt', bOld);
  fs.add('bob', 'keep.txt', bNotes);
  fs.delete(bOld); // bob deleted this himself
  fs.delete(aNotes); // overwrites deletedAt on bob's already deleted files

  fs.repair();
  assert.deepEqual(alive(fs, 'bob'), ['/home', '/home/Documents', '/home/Documents/Notes', '/home/Documents/Notes/keep.txt']);
});

test('renames a restored file when its name was taken since', () => {
  const fs = new OldFs();
  const a = home(fs, 'alice');
  const b = home(fs, 'bob');
  const aNotes = fs.add('alice', 'Notes', a.docs);
  const bNotes = fs.add('bob', 'Notes', b.docs);
  fs.add('bob', 'todo.txt', bNotes);
  fs.delete(aNotes);
  fs.add('bob', 'todo.txt', bNotes); // bob made a new one after his vanished

  const plan = fs.repair();
  assert.equal(plan.restore[0].newName, 'todo (restored).txt');
  assert.deepEqual(alive(fs, 'bob').filter((p) => p.includes('todo')), ['/home/Documents/Notes/todo (restored).txt', '/home/Documents/Notes/todo.txt']);
});

test('does not restore into a folder that is deleted', () => {
  const fs = new OldFs();
  const a = home(fs, 'alice');
  const b = home(fs, 'bob');
  const aNotes = fs.add('alice', 'Notes', a.docs);
  const bNotes = fs.add('bob', 'Notes', b.docs);
  fs.add('bob', 'x.txt', bNotes);
  fs.delete(aNotes); // wrongly deletes x.txt
  bNotes.isDeleted = true; bNotes.deletedAt = new Date(Date.UTC(2027, 0, 1)); // later, Notes is deleted

  // Bob deleted Notes himself: x.txt stays deleted, nothing to report
  fs.deletes.push({ nodeId: bNotes.id });
  let plan = planRepair(fs.nodes, fs.deletes);
  assert.equal(plan.restore.length + plan.skipped.length, 0);

  // No record of who deleted Notes: x.txt is reported, not restored
  fs.deletes.pop();
  plan = planRepair(fs.nodes, fs.deletes);
  assert.equal(plan.restore.length, 0);
  assert.equal(plan.skipped.length, 1);
  assert.match(plan.skipped[0].reason, /folder is deleted/);
});

test("corrects paths that another user's rename rewrote", () => {
  const fs = new OldFs();
  const a = home(fs, 'alice');
  const b = home(fs, 'bob');
  fs.add('alice', 'a.txt', a.docs);
  fs.add('bob', 'b.txt', b.docs);
  const bDocs2 = fs.add('bob', 'Documents2', b.home);
  fs.add('bob', 'c.txt', bDocs2);

  fs.rename(a.docs, 'Papers');
  assert.ok(alive(fs, 'bob').includes('/home/Papers/b.txt'), "the old bug rewrote bob's path");

  const plan = fs.repair();
  assert.ok(plan.paths.length >= 4);
  assert.deepEqual(alive(fs, 'bob'), ['/home', '/home/Documents', '/home/Documents/b.txt', '/home/Documents2', '/home/Documents2/c.txt']);
  assert.deepEqual(alive(fs, 'alice'), ['/home', '/home/Papers', '/home/Papers/a.txt']);
});

test('restores the contents of a same-named folder of the same user', () => {
  const fs = new OldFs();
  const a = home(fs, 'alice');
  const x = fs.add('alice', 'x', a.docs);
  fs.add('alice', 'x1.txt', x);
  const y = fs.add('alice', 'y', a.docs);
  fs.add('alice', 'y1.txt', y);
  fs.rename(y, 'x'); // the old code allowed a duplicate name
  fs.delete(y);

  fs.repair();
  assert.deepEqual(alive(fs, 'alice'), ['/home', '/home/Documents', '/home/Documents/x', '/home/Documents/x/x1.txt']);
});

test('works out the deleted folder without a delete record, and skips unclear deletes', () => {
  const fs = new OldFs();
  const a = home(fs, 'alice');
  const b = home(fs, 'bob');
  const aNotes = fs.add('alice', 'Notes', a.docs);
  const bNotes = fs.add('bob', 'Notes', b.docs);
  fs.add('bob', 'b.txt', bNotes);
  fs.delete(aNotes, { audited: false });
  assert.equal(fs.repair().restore.length, 1);

  // Two unrelated folders deleted at the same instant, no records
  const fs2 = new OldFs();
  const p = fs2.add('carol', 'p');
  const q = fs2.add('carol', 'q');
  const at = new Date();
  for (const n of [p, q]) { n.isDeleted = true; n.deletedAt = at; }
  const plan = fs2.repair();
  assert.equal(plan.unclearDeletes.length, 1);
  assert.equal(plan.restore.length, 0);
});

test('leaves folder loops alone and reports them', () => {
  const fs = new OldFs();
  const p = fs.add('alice', 'p');
  const q = fs.add('alice', 'q', p);
  p.parentId = q.id;
  const plan = fs.repair();
  assert.deepEqual(plan.loops.sort(), [p.id, q.id].sort());
  assert.equal(plan.paths.length, 0);
});

test('finds nothing to do on healthy data, and nothing on a second run', () => {
  const fs = new OldFs();
  const a = home(fs, 'alice');
  const b = home(fs, 'bob');
  const gone = fs.add('alice', 'gone.txt', a.docs);
  fs.add('bob', 'keep.txt', b.docs);
  fs.delete(gone);
  const plan = fs.repair();
  assert.deepEqual([plan.restore, plan.skipped, plan.paths, plan.unclearDeletes, plan.loops].map((x) => x.length), [0, 0, 0, 0, 0]);

  const damaged = new OldFs();
  const da = home(damaged, 'alice');
  const db = home(damaged, 'bob');
  damaged.add('bob', 'x.txt', db.docs);
  damaged.rename(da.docs, 'D');
  damaged.delete(da.docs);
  damaged.repair();
  const again = damaged.repair();
  assert.equal(again.restore.length + again.paths.length, 0);
});

test('restoredName keeps the extension', () => {
  assert.equal(restoredName('notes.txt', 1), 'notes (restored).txt');
  assert.equal(restoredName('notes.txt', 2), 'notes (restored 2).txt');
  assert.equal(restoredName('Folder', 1), 'Folder (restored)');
  assert.equal(restoredName('.env', 1), '.env (restored)');
});
