#!/usr/bin/env node
/**
 * Carefully guarded cleanup for ONE canonical, currently unserved VPS
 * development checkout. Never deletes releases, other apps, databases,
 * credentials, uploaded files or runtime backups.
 *
 * Default is DRY RUN. --apply requires clean Git and zero other processes
 * whose current working directories are inside the checkout.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readlinkSync, readdirSync, realpathSync, rmSync, statfsSync } from 'node:fs';
import { join, sep } from 'node:path';

const EXPECTED='/home/lightworld/webapps/lightworld-connect';
const root=realpathSync(process.cwd());
const apply=process.argv.includes('--apply');
const candidates=['.next','node_modules','tsconfig.tsbuildinfo'];

function git(...args) {
  return execFileSync('git',['-c','safe.directory='+EXPECTED,...args],{cwd:root,encoding:'utf8',
    timeout:10000,stdio:['ignore','pipe','pipe']}).trim();
}

function fail(message) { throw new Error('Cleanup refused: '+message); }

function runningFromCheckout() {
  const active=[];
  for(const pid of readdirSync('/proc').filter(v=>/^\d+$/.test(v))) {
    const value=Number(pid);
    if(value===process.pid||value===process.ppid)continue;
    try {
      const cwd=readlinkSync('/proc/'+pid+'/cwd');
      if(cwd===root||cwd.startsWith(root+sep))active.push(value);
    } catch { /* Inaccessible or exited system process; only positive matches block. */ }
  }
  return active;
}

function gib(bytes) { return (bytes/1073741824).toFixed(3)+' GiB'; }

try {
  if(root!==EXPECTED||process.cwd()!==EXPECTED) {
    fail('run from the exact canonical Lightworld Connect checkout only');
  }
  if(git('rev-parse','--show-toplevel')!==root)fail('Git checkout root mismatch');
  if(git('status','--porcelain','--untracked-files=normal')) {
    fail('uncommitted or untracked source changes must be committed first');
  }
  if(apply) {
    const pids=runningFromCheckout();
    if(pids.length)fail('other processes are running inside this checkout');
  }
  const permitted=[];
  for(const name of candidates) {
    const path=join(root,name);
    if(!existsSync(path))continue;
    const stat=lstatSync(path);
    if(stat.isSymbolicLink())fail('candidate is a symlink: '+name);
    if(name==='tsconfig.tsbuildinfo'?!stat.isFile():!stat.isDirectory()) {
      fail('unexpected cache entry type: '+name);
    }
    try { git('check-ignore','-q','--',name); }
    catch { fail('candidate not ignored by Git: '+name); }
    if(git('ls-files','--',name))fail('tracked content found under '+name);
    permitted.push({name,path});
  }
  process.stdout.write('Canonical checkout: '+root+'\n');
  process.stdout.write('Mode: '+(apply?'APPLY':'DRY RUN')+'\n');
  process.stdout.write('Eligible ignored build artifacts: '+(permitted.map(x=>x.name).join(', ')||'none')+'\n');
  if(!apply) {
    process.stdout.write('No files were removed. Use --apply only when the app is not running.\n');
  } else {
    const before=statfsSync(root);
    for(const candidate of permitted) {
      // Exact allowlisted path. No wildcard, no sibling traversal.
      rmSync(candidate.path,{recursive:true,force:false,maxRetries:2,retryDelay:250});
      process.stdout.write('Removed disposable build cache: '+candidate.name+'\n');
    }
    const after=statfsSync(root);
    process.stdout.write('Free space before: '+gib(Number(before.bavail)*Number(before.bsize))+'\n');
    process.stdout.write('Free space after: '+gib(Number(after.bavail)*Number(after.bsize))+'\n');
    process.stdout.write('Git source, secrets, uploads, backups and all other apps preserved.\n');
  }
} catch(error) {
  process.stderr.write(error.message+'\n');
  process.exitCode=1;
}
