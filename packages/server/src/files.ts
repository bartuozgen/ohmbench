import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

export const fileRevision = (content: string | Buffer) => createHash('sha256').update(content).digest('hex');

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export function inside(root: string, file: string) {
  const rel = path.relative(root, file);
  return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep);
}
export class Files {
  readonly root: string;
  private readonly pdkRoot?:string;
  constructor(root: string, readonly libraries: string[] = [], pdkRoot?:string) {
    this.root = fs.realpathSync(root);
    if(pdkRoot && fs.existsSync(pdkRoot)) this.pdkRoot = fs.realpathSync(pdkRoot);
  }
  readPath(name: string) {
    const file = fs.realpathSync(path.resolve(this.root, name));
    if (!inside(this.root, file) && !(this.pdkRoot && inside(this.pdkRoot,file)) && !this.libraries.some(p => inside(p, file))) throw new HttpError(403, 'Outside configured paths');
    return file;
  }
  bytes(name: string) {
    const file = this.readPath(name);
    const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    try {
      if (process.platform === 'linux') this.readPath(fs.realpathSync('/proc/self/fd/' + fd));
      const stat = fs.fstatSync(fd);
      if (!stat.isFile()) throw new HttpError(400, 'Regular file required');
      return { path: file, bytes: fs.readFileSync(fd), mtime: stat.mtimeMs };
    } finally { fs.closeSync(fd); }
  }
  read(name:string) {
    const {path,bytes,mtime}=this.bytes(name);
    return {path,text:new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes),mtime};
  }
  destination(name: string) {
    const dest = path.resolve(this.root, name);
    const parent = fs.realpathSync(path.dirname(dest));
    if (!inside(this.root, parent) || !inside(this.root, dest)) throw new HttpError(403, 'Outside workspace');
    const result = path.join(parent, path.basename(dest));
    if (fs.lstatSync(result, { throwIfNoEntry: false })?.isSymbolicLink()) throw new HttpError(403, 'Symbolic link destination');
    return result;
  }
  directory(name: string) {
    const dir = this.destination(name);
    fs.mkdirSync(dir, { recursive: true });
    return this.destination(name);
  }
  save(name: string, text: string, base: number | null | undefined, revision?: string) {
    const file = this.destination(name);
    const parent = fs.openSync(path.dirname(file), fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
    try {
      const dir = process.platform === 'linux' ? '/proc/self/fd/' + parent : path.dirname(file);
      if (!inside(this.root, fs.realpathSync(dir))) throw new HttpError(403, 'Outside workspace');
      const dest = path.join(dir, path.basename(file));
      const stat = fs.lstatSync(dest, { throwIfNoEntry: false });
      if (stat && !stat.isFile()) throw new HttpError(403, 'Regular file required');
      const check = (current: fs.Stats | undefined) => {
        if (base !== undefined && base !== (current?.mtimeMs ?? null)) throw new HttpError(409, 'File changed on disk');
        if (revision === undefined) return;
        if (current?.isFile()) {
          try {
            const currentFd = fs.openSync(dest, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
            try {
              if (fs.fstatSync(currentFd).isFile() && fileRevision(fs.readFileSync(currentFd)) === revision) return;
            } finally { fs.closeSync(currentFd); }
          } catch (error) {
            if (!['ENOENT', 'ELOOP'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
          }
        }
        throw new HttpError(409, 'File changed on disk');
      };
      check(stat);
      const temp = path.join(dir, '.ohmbench-' + randomUUID());
      const fd = fs.openSync(temp, 'wx', stat?.mode ?? 0o666);
      try {
        fs.writeFileSync(fd, text);
        if (stat) fs.fchmodSync(fd, stat.mode & 0o7777);
        if(stat && fs.fstatSync(fd).mtimeMs<=stat.mtimeMs) {
          fs.futimesSync(fd,stat.atime,new Date(Math.ceil(stat.mtimeMs)+1));
        }
        fs.fsyncSync(fd);
        if (base !== undefined || revision !== undefined) check(fs.lstatSync(dest, { throwIfNoEntry: false }));
        if(base===null) {
          try { fs.linkSync(temp,dest); }
          catch(e) { if((e as NodeJS.ErrnoException).code==='EEXIST') throw new HttpError(409,'File changed on disk'); throw e; }
        } else fs.renameSync(temp,dest);
        return { mtime: fs.fstatSync(fd).mtimeMs, revision: fileRevision(text) };
      } finally { fs.closeSync(fd); fs.rmSync(temp, { force: true }); }
    } finally { fs.closeSync(parent); }
  }
  resolve(ref: string, from: string) {
    for (const dir of [...this.libraries, from ? path.dirname(path.resolve(this.root, from)) : this.root]) {
      try {
        const file = this.readPath(path.resolve(dir, ref));
        if (fs.statSync(file).isFile()) return file;
      } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT' && (e as NodeJS.ErrnoException).code !== 'ENOTDIR') throw e; }
    }
    return null;
  }
}
export function* walk(root: string, sub = '', hidden = false): Generator<string> {
  for (const item of fs.readdirSync(path.join(root, sub), { withFileTypes: true })) {
    if (!hidden && (item.name.startsWith('.') || item.name === 'node_modules')) continue;
    const name = path.join(sub, item.name);
    if (item.isDirectory()) yield* walk(root, name, hidden);
    else if (item.isFile()) yield name;
  }
}
