import test from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync} from 'node:fs';
import {join,relative,resolve} from 'node:path';
import {spawnSync} from 'node:child_process';

const root=resolve(import.meta.dirname,'..');
function scripts(dir){
 return readdirSync(dir,{withFileTypes:true}).flatMap(entry=>{
  const path=join(dir,entry.name);
  if(entry.isSymbolicLink())return [];
  if(entry.isDirectory())return scripts(path);
  return entry.isFile()&&entry.name.endsWith('.mjs')?[path]:[];
 });
}
test('all checked-in executable MJS scripts parse without running them',{timeout:120000},()=>{
 const files=['tests','e2e','scripts','ops','db'].flatMap(dir=>scripts(join(root,dir))).sort();
 assert.ok(files.length>0,'No executable scripts discovered');
 const failures=[];
 for(const file of files){
  const result=spawnSync(process.execPath,['--check',file],{cwd:root,encoding:'utf8',timeout:5000});
  if(result.error||result.status!==0)failures.push(relative(root,file)+': '+(result.error?.message||result.stderr||'No parser output'));
 }
 assert.deepEqual(failures,[],'Syntax preflight failed before integration tests');
});
