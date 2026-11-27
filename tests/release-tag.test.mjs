import test from 'node:test';
import assert from 'node:assert/strict';
import { checkReleaseTag, assertReleaseTag } from '../ops/validate-release-tag.mjs';

test('strict release candidates match the versioned source, never stable tags',()=>{
  for(const v of ['v0.1.0-rc.1','v0.1.0-rc.2','v0.1.0-rc.99']) {
    assert.equal(checkReleaseTag(v,'0.1.0'),true,v);
    assert.deepEqual(assertReleaseTag(v,'0.1.0'),{
      tag:v,version:'0.1.0',productionAllowed:false,
    });
  }
  for(const tag of [
    'v0.1.0','v0.1.0-rc.0','v0.1.0-rc.01',
    'v00.1.0-rc.1','v0.01.0-rc.1','v0.1.00-rc.1',
    'v0.1.0-rc.1-extra','v0.1.1-rc.1','v0.1.0-beta.1',
    '0.1.0-rc.1','refs/tags/v0.1.0-rc.1','v0.1.0-rc.1\n',
    'v0.1.0-rc.1/../../secret',
  ]) {
    assert.equal(checkReleaseTag(tag,'0.1.0'),false,tag);
    assert.throws(()=>assertReleaseTag(tag,'0.1.0'),/Only/);
  }
});

test('GitHub prerelease needs an exact tag ref in Actions',()=>{
  const valid={
    GITHUB_ACTIONS:'true',
    GITHUB_REF_TYPE:'tag',
    GITHUB_REF_NAME:'v0.1.0-rc.1',
    GITHUB_REF:'refs/tags/v0.1.0-rc.1',
  };
  assert.equal(assertReleaseTag('v0.1.0-rc.1','0.1.0',valid).productionAllowed,false);
  for(const bad of [
    {GITHUB_REF_TYPE:'branch'},
    {GITHUB_REF:'refs/heads/main'},
    {GITHUB_REF_NAME:'v0.1.0-rc.2'},
  ]) {
    assert.throws(()=>assertReleaseTag('v0.1.0-rc.1','0.1.0',{...valid,...bad}),/Refusing/);
  }
});
