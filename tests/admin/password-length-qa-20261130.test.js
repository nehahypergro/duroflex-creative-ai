'use strict';
// QA fixes 30 Nov 2026 (group B), DEF-196. Before: sign-in cut a typed password to its first 128 characters, so a
// 128-character password plus anything after it was accepted. Saved passwords were always 12–128 characters (setting
// and changing a password has refused anything longer since the accounts module was written), so refusing a longer
// password at sign-in cannot lock anyone out: their real password is still 128 characters or fewer.
const {test,before,after}=require('node:test'),assert=require('node:assert/strict');
const {MongoMemoryReplSet}=require('mongodb-memory-server'),{MongoClient}=require('mongodb');
const {MongoAccounts}=require('../../lib/admin/accounts');
let repl,client,accounts,admin,member;
const long='L'.repeat(127)+'9';// exactly 128 characters
before(async()=>{repl=await MongoMemoryReplSet.create({replSet:{count:1},instanceOpts:[{launchTimeout:60000}]});client=await new MongoClient(repl.getUri()).connect();accounts=new MongoAccounts(client,client.db('qa_passwords'));await accounts.init();admin=await accounts.create({username:'admin',name:'Admin',password:'fixture-password-123'},null,{bootstrap:true});member=await accounts.create({username:'member',name:'Member',password:long},admin);});
after(async()=>{await client?.close();await repl?.stop();});

test('DEF-196: sign-in refuses a password over 128 characters instead of checking only its first 128',async()=>{
 assert.equal((await accounts.login('member',long,'qa-1')).user.id,member.id,'the exact 128-character password still signs in');
 for(const typed of [long+'x',long+'anything else']){
  const error=await accounts.login('member',typed,'qa-2').then(()=>null,e=>e);
  assert.ok(error,'a longer password is refused');assert.equal(error.status,400);assert.match(error.message,/128 characters/);
 }
 // The refusal is the same whether or not the account exists, so it reveals nothing about usernames.
 const unknown=await accounts.login('nobody','x'.repeat(129),'qa-3').then(()=>null,e=>e);assert.equal(unknown.status,400);assert.match(unknown.message,/128 characters/);
});

test('DEF-196: setting or changing a password over 128 characters gets a clear message; a longer current password never matches',async()=>{
 await assert.rejects(accounts.create({username:'toolong',name:'Too long',password:'p'.repeat(129)},admin),{status:400,message:/12 to 128 characters.*129/});
 await assert.rejects(accounts.change(member,{userId:member.id,password:'n'.repeat(200),currentPassword:long}),{status:400,message:/12 to 128 characters.*200/});
 await assert.rejects(accounts.change(member,{userId:member.id,password:'new-password-12345',currentPassword:long+'extra'}),{status:403,message:/Current password is incorrect/});
 await accounts.change(member,{userId:member.id,password:'new-password-12345',currentPassword:long});
 assert.equal((await accounts.login('member','new-password-12345','qa-4')).user.id,member.id);
});
