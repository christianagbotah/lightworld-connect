import test from 'node:test';
import assert from 'node:assert/strict';
import {isRestrictedVoucherWriter as allowed} from '../src/lib/voucher-writer-privilege-policy.ts';
const role='lwc_ci_voucher_writer';
const safe={actual:role,login:role,elevated:false,unsafe:false,role_membership:false,schema_create:false,sequence_access:false,row_security:'on',permitted:true};
test('accepts only the expected restricted login with all probes present',()=>{assert.equal(allowed(safe,role),true);assert.equal(allowed(safe,'other'),false);assert.equal(allowed(safe,'x;select'),false);});
test('rejects every elevated privilege or capability',()=>{for(const field of ['elevated','unsafe','role_membership','schema_create','sequence_access'])assert.equal(allowed({...safe,[field]:true},role),false,field);});
test('rejects missing and nonboolean privilege probes',()=>{for(const field of Object.keys(safe)){const copy={...safe};delete copy[field];assert.equal(allowed(copy,role),false,field);}for(const field of ['elevated','unsafe','role_membership','schema_create','sequence_access'])for(const value of [null,0,'false'])assert.equal(allowed({...safe,[field]:value},role),false);});
test('rejects impersonation, disabled RLS and missing procedure access',()=>{for(const patch of [{login:'other'},{actual:'other'},{row_security:'off'},{permitted:false},{permitted:'true'}])assert.equal(allowed({...safe,...patch},role),false);assert.equal(allowed(null,role),false);});
