#!/usr/bin/env node
/**
 * Only strict semver release candidates can publish developmental archives.
 * Stable tags intentionally have no release path until independent production
 * readiness sign-off exists. This file does not deploy to the VPS.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { basename, dirname, resolve } from 'node:path';

const pattern=/^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)-rc\.([1-9][0-9]*)$/;
export function checkReleaseTag(tag,version) {
  if(typeof tag!=='string'||typeof version!=='string')return false;
  const match=pattern.exec(tag);
  return !!match && [match[1],match[2],match[3]].join('.')===version;
}

export function assertReleaseTag(tag,version,env={}) {
  if(!checkReleaseTag(tag,version)) throw new Error(
    'Only vMAJOR.MINOR.PATCH-rc.NUM prereleases matching package.json are permitted.',
  );
  if(env.GITHUB_ACTIONS==='true' &&
    (env.GITHUB_REF_TYPE!=='tag'||env.GITHUB_REF_NAME!==tag||
      !/^refs\/tags\/v/.test(env.GITHUB_REF||''))) {
    throw new Error('Refusing release outside an exact GitHub version tag.');
  }
  return {tag,version,productionAllowed:false};
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try {
    const p=resolve(dirname(fileURLToPath(import.meta.url)),'../package.json');
    const pkg=JSON.parse(readFileSync(p,'utf8'));
    const tag=process.argv[2]||process.env.GITHUB_REF_NAME;
    const result=assertReleaseTag(tag,pkg.version,process.env);
    process.stdout.write('Validated development-only GitHub prerelease: '+result.tag+'\n');
  } catch(err) {
    process.stderr.write('Version validation failed: '+err.message+'\n');
    process.exitCode=1;
  }
}
