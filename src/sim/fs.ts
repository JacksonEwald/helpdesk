// The pretend disk: files, folders, links, owners, permissions and free space.
export type Kind = 'file' | 'dir' | 'link';
export interface Inode {
  kind: Kind; mode: number; owner: string; group: string; mtime: number;
  content: string;
  /** Extra bytes a file counts as, so a 30 GB log doesn't need 30 GB of text. They sit before `content`. */
  bulk: number;
  kids: Map<string, Inode>; target: string; linked: boolean;
}
export interface Cred { user: string; groups: string[] }

const TEXT: Record<string, string> = {
  ENOENT: 'No such file or directory', EACCES: 'Permission denied', ENOTDIR: 'Not a directory',
  EISDIR: 'Is a directory', EEXIST: 'File exists', ENOTEMPTY: 'Directory not empty',
  ENOSPC: 'No space left on device', EPERM: 'Operation not permitted', ELOOP: 'Too many levels of symbolic links',
};
export class FsError extends Error {
  code: string;
  constructor(code: string) { super(TEXT[code] ?? code); this.code = code; }
}

export const GZ = '\x1f\x8b';
const enc = new TextEncoder();
export const bytes = (s: string) => enc.encode(s).length;
export const ROOT: Cred = { user: 'root', groups: ['root'] };

export function normalize(path: string, cwd = '/'): string {
  const out: string[] = [];
  for (const p of (path.startsWith('/') ? path : cwd + '/' + path).split('/')) {
    if (!p || p === '.') continue;
    if (p === '..') out.pop(); else out.push(p);
  }
  return '/' + out.join('/');
}
export const dirname = (p: string) => p.slice(0, p.lastIndexOf('/')) || '/';
export const basename = (p: string) => p.slice(p.lastIndexOf('/') + 1) || '/';

export class Disk {
  root: Inode;
  capacity: number;
  now: () => number;
  /** Files a running program has open. A deleted file keeps using space until its program lets go. */
  held = new Map<string, { node: Inode; pid: number; path: string }>();

  constructor(capacity: number, now: () => number) {
    this.capacity = capacity; this.now = now;
    this.root = this.make('dir', 0o755, 'root', 'root');
  }
  make(kind: Kind, mode: number, owner: string, group: string, content = ''): Inode {
    return { kind, mode, owner, group, mtime: this.now(), content, bulk: 0, kids: new Map(), target: '', linked: true };
  }
  can(n: Inode, c: Cred, bit: 4 | 2 | 1): boolean {
    if (c.user === 'root') return bit !== 1 || n.kind === 'dir' || (n.mode & 0o111) !== 0;
    const shift = n.owner === c.user ? 6 : c.groups.includes(n.group) ? 3 : 0;
    return ((n.mode >> shift) & bit) !== 0;
  }
  /** Walk to a path. Every folder on the way needs the x permission. */
  node(path: string, c: Cred = ROOT, follow = true, depth = 0): Inode {
    if (depth > 10) throw new FsError('ELOOP');
    let cur = this.root, at = '';
    const parts = path.split('/').filter(Boolean);
    for (let i = 0; i < parts.length; i++) {
      if (cur.kind !== 'dir') throw new FsError('ENOTDIR');
      if (!this.can(cur, c, 1)) throw new FsError('EACCES');
      const next = cur.kids.get(parts[i]);
      if (!next) throw new FsError('ENOENT');
      if (next.kind === 'link' && (follow || i < parts.length - 1)) {
        const rest = parts.slice(i + 1).join('/');
        return this.node(normalize(next.target + (rest ? '/' + rest : ''), at || '/'), c, follow, depth + 1);
      }
      cur = next; at += '/' + parts[i];
    }
    if (path.length > 1 && path.endsWith('/') && cur.kind !== 'dir') throw new FsError('ENOTDIR');
    return cur;
  }
  /** Follow links to the real path, so a new file lands in the right place. */
  real(path: string, depth = 0): string {
    if (depth > 10) throw new FsError('ELOOP');
    let at = '';
    const parts = path.split('/').filter(Boolean);
    for (let i = 0; i < parts.length; i++) {
      let n: Inode | undefined;
      try { n = this.node(at + '/' + parts[i], ROOT, false); } catch { n = undefined; }
      if (n?.kind === 'link') return this.real(normalize([n.target, ...parts.slice(i + 1)].join('/'), at || '/'), depth + 1);
      at += '/' + parts[i];
    }
    return at || '/';
  }
  exists(path: string, c: Cred = ROOT, follow = true): boolean { try { this.node(path, c, follow); return true; } catch { return false; } }
  size(n: Inode): number {
    if (n.kind === 'dir') return 4096;
    if (n.kind === 'link') return bytes(n.target);
    if (n.content.startsWith(GZ)) return 20 + Math.floor((n.content.length - 2) / 4);
    return n.bulk + bytes(n.content);
  }
  /** Space used below a node, in whole 4 KB blocks like a real disk. */
  blocks(n: Inode): number {
    if (n.kind === 'dir') { let t = 4096; for (const k of n.kids.values()) t += this.blocks(k); return t; }
    return n.kind === 'link' ? 0 : Math.ceil(this.size(n) / 4096) * 4096;
  }
  used(): number {
    let t = this.blocks(this.root);
    const seen = new Set<Inode>();
    for (const h of this.held.values()) if (!h.node.linked && !seen.has(h.node)) { seen.add(h.node); t += this.blocks(h.node); }
    return t;
  }
  free(): number { return Math.max(0, this.capacity - this.used()); }

  read(path: string, c: Cred = ROOT): string {
    const n = this.node(path, c);
    if (n.kind === 'dir') throw new FsError('EISDIR');
    if (!this.can(n, c, 4)) throw new FsError('EACCES');
    return n.content;
  }
  list(path: string, c: Cred = ROOT): [string, Inode][] {
    const n = this.node(path, c);
    if (n.kind !== 'dir') throw new FsError('ENOTDIR');
    if (!this.can(n, c, 4)) throw new FsError('EACCES');
    return [...n.kids].sort((a, b) => (a[0] < b[0] ? -1 : 1));
  }
  /** Put new text in an open file, if the disk has room. */
  put(n: Inode, text: string, append = false) {
    const next = append ? n.content + text : text;
    const was = this.blocks(n);
    const now = Math.ceil(((append ? n.bulk : 0) + bytes(next)) / 4096) * 4096;
    if (now > was && now - was > this.free()) throw new FsError('ENOSPC');
    n.content = next; if (!append) n.bulk = 0;
    n.mtime = this.now();
  }
  private parent(path: string, c: Cred): Inode {
    const p = this.node(dirname(path), c);
    if (p.kind !== 'dir') throw new FsError('ENOTDIR');
    return p;
  }
  private writable(path: string, c: Cred): Inode {
    const p = this.parent(path, c);
    if (!this.can(p, c, 2) || !this.can(p, c, 1)) throw new FsError('EACCES');
    return p;
  }
  private sticky(p: Inode, n: Inode, c: Cred) {
    if ((p.mode & 0o1000) && c.user !== 'root' && n.owner !== c.user && p.owner !== c.user) throw new FsError('EPERM');
  }
  write(path: string, text: string, c: Cred = ROOT, append = false): Inode {
    path = this.real(path);
    let n: Inode | null = null;
    try { n = this.node(path, c); } catch (e) { if ((e as FsError).code !== 'ENOENT') throw e; }
    if (n) {
      if (n.kind === 'dir') throw new FsError('EISDIR');
      if (!this.can(n, c, 2)) throw new FsError('EACCES');
      this.put(n, text, append);
      return n;
    }
    const p = this.writable(path, c);
    n = this.make('file', 0o644, c.user, c.groups[0]);
    if (this.free() < (text ? 4096 : 0)) throw new FsError('ENOSPC');
    p.kids.set(basename(path), n); p.mtime = this.now();
    this.put(n, text);
    return n;
  }
  mkdir(path: string, c: Cred = ROOT): Inode {
    if (this.exists(path, ROOT)) throw new FsError('EEXIST');
    const p = this.writable(path, c);
    if (this.free() < 4096) throw new FsError('ENOSPC');
    const n = this.make('dir', 0o755, c.user, c.groups[0]);
    p.kids.set(basename(path), n); p.mtime = this.now();
    return n;
  }
  symlink(target: string, path: string, c: Cred = ROOT) {
    if (this.exists(path, ROOT, false)) throw new FsError('EEXIST');
    const p = this.writable(path, c);
    const n = this.make('link', 0o777, c.user, c.groups[0]); n.target = target;
    p.kids.set(basename(path), n);
  }
  unlink(path: string, c: Cred = ROOT, recursive = false) {
    const n = this.node(path, c, false);
    const p = this.writable(path, c);
    this.sticky(p, n, c);
    if (n.kind === 'dir' && n.kids.size) {
      if (!recursive) throw new FsError('ENOTEMPTY');
      for (const k of [...n.kids.keys()]) this.unlink(path.replace(/\/$/, '') + '/' + k, c, true);
    }
    p.kids.delete(basename(path)); n.linked = false; p.mtime = this.now();
  }
  rename(from: string, to: string, c: Cred = ROOT) {
    const n = this.node(from, c, false);
    const a = this.writable(from, c), b = this.writable(to, c);
    this.sticky(a, n, c);
    const old = b.kids.get(basename(to));
    if (old === n) return;
    if (old?.kind === 'dir') throw new FsError('EISDIR');
    if (old) { this.sticky(b, old, c); old.linked = false; }
    a.kids.delete(basename(from)); b.kids.set(basename(to), n);
  }
  /** Setup helper: make a file and the folders above it. */
  plant(path: string, text: string, o: { mode?: number; own?: string; age?: number; bulk?: number } = {}): Inode {
    this.plantDir(dirname(path));
    const [owner, group] = (o.own ?? 'root:root').split(':');
    const n = this.make('file', o.mode ?? 0o644, owner, group, text);
    n.bulk = o.bulk ?? 0; n.mtime = this.now() - (o.age ?? 40 * 86400e3);
    this.node(dirname(path)).kids.set(basename(path), n);
    return n;
  }
  plantDir(path: string, o: { mode?: number; own?: string } = {}): Inode {
    let cur = this.root;
    for (const part of path.split('/').filter(Boolean)) {
      let k = cur.kids.get(part);
      if (k?.kind === 'link') k = this.node(normalize(k.target));
      if (!k) { k = this.make('dir', 0o755, 'root', 'root'); k.mtime -= 40 * 86400e3; cur.kids.set(part, k); }
      cur = k;
    }
    if (o.mode !== undefined) cur.mode = o.mode;
    if (o.own) [cur.owner, cur.group] = o.own.split(':');
    return cur;
  }
}
