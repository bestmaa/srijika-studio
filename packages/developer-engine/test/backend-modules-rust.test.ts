import { execFile } from 'node:child_process';
import { copyFile, cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, it, onTestFinished } from 'vitest';
import { inspectBackendArchitecture } from '../src/backend/architecture-only.js';
import { initializeBackend } from '../src/backend/database.js';
import { planBackendMigration, runBackendMigrations } from '../src/backend/migrations.js';
import { catalog } from '../src/backend/modules/catalog.js';
import { resource } from '../src/backend/modules/definition.js';
import { nativeSources } from '../src/backend/modules/native.js';
import { rustModules } from '../src/backend/modules/native-rust.js';
import { SrijikaProjectFileSystem } from '../src/project-filesystem.js';
import { withPostgres } from './rust-postgres.js';

const repo = fileURLToPath(new URL('../../../', import.meta.url));

it('ships owner-checked, bounded Rust modules with no JavaScript server imports', () => {
  expect(Object.keys(rustModules).sort()).toEqual([
    'file-upload',
    'inventory',
    'notifications',
    'reporting',
    'settings',
  ]);
  for (const files of Object.values(rustModules)) {
    expect(files['mod.rs']).toBeTruthy();
    expect(files['guard.rs']).toContain('owner=1 AND active=1');
    for (const [path, code] of Object.entries(files)) {
      expect(path).toMatch(/^([a-z_]+\/)*[a-z_]+\.rs$/u);
      expect(code.split('\n').filter((line) => line.trim()).length, path).toBeLessThanOrEqual(28);
    }
  }
});

async function write(path: string, source: string) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, source);
}

async function declarations(root: string, url?: string) {
  await initializeBackend(root, url ? 'postgres' : 'sqlite');
  for (const module of catalog) {
    for (const [name, fields] of Object.entries(module.resources)) {
      await write(join(root, 'src/features', name, name + '.resource.ts'), resource(name, fields));
    }
  }
  await planBackendMigration(root);
  await runBackendMigrations(root, 'apply', url);
}

async function starter(work: string, root: string) {
  const manifest = await readFile(join(repo, 'examples/rust-postgres/Cargo.toml'), 'utf8');
  await write(
    join(root, 'Cargo.toml'),
    manifest + 'srijika-sqlite = { path = "../../crates/backend-sqlite" }\n',
  );
  await copyFile(join(repo, 'packages/cli/scripts/sqlite-orders.lock'), join(root, 'Cargo.lock'));
  await Promise.all(
    ['storage', 'identity', 'operations', 'sqlite'].map(async (name) => {
      const dir = 'crates/backend-' + name;
      await mkdir(join(work, dir), { recursive: true });
      await Promise.all([
        copyFile(join(repo, dir, 'Cargo.toml'), join(work, dir, 'Cargo.toml')),
        cp(join(repo, dir, 'src'), join(work, dir, 'src'), { recursive: true }),
      ]);
    }),
  );
}

async function sources(root: string) {
  const fs = await SrijikaProjectFileSystem.open(root);
  await nativeSources(
    fs,
    '',
    'rust',
    Object.keys(rustModules),
    (path, source) => write(join(root, path), source),
    {},
    {},
  );
}

it('registers Rust modules without crossing owner boundaries', async () => {
  const root = await mkdtemp(join(tmpdir(), 'modules-sources-'));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  await sources(root);
  const check = await inspectBackendArchitecture(root, 'rust');
  expect(check.diagnostics).toEqual([]);
  expect(check.files.map(({ path }) => path)).toContain('src/shared/modules/settings/mod.rs');
});

const rust = process.env['SRIJIKA_TEST_RUST'] === '1';
const bin = process.env['SRIJIKA_TEST_POSTGRES_BIN'];

async function workspace() {
  const work = await mkdtemp(join(tmpdir(), 'modules-rust-'));
  onTestFinished(() => rm(work, { recursive: true, force: true }));
  const root = join(work, 'apps/api');
  await mkdir(root, { recursive: true });
  await starter(work, root);
  return { root, work };
}
async function execute(work: string, root: string, runtime?: string) {
  await sources(root);
  await Promise.all(
    Object.entries(checks).map(([path, code]) => write(join(root, 'tests', path), code)),
  );
  const target = resolve(process.env['CARGO_TARGET_DIR'] || work, 'modules-rust');
  const keys = [
    'HOME',
    'PATH',
    'CARGO_HOME',
    'RUSTUP_HOME',
    'RUSTUP_TOOLCHAIN',
    'CARGO_NET_OFFLINE',
  ];
  const env = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  const { stdout } = await promisify(execFile)(
    'cargo',
    ['test', '--quiet', '--locked', '--test', 'modules', '--target-dir', target],
    { cwd: root, timeout: 420000, env: { ...env, DATABASE_URL: runtime } },
  );
  expect(stdout).toContain('1 passed; 0 failed');
}
it.runIf(rust && (!!bin || process.env['SRIJIKA_TEST_SQLITE'] === '1'))(
  'executes all Rust templates on migrated SQLite with the starter lockfile',
  async () => {
    const { root, work } = await workspace();
    await declarations(root);
    await execute(work, root);
  },
  480000,
);
it.runIf(rust && !!bin)(
  'runs the same Rust modules against restricted PostgreSQL',
  async () => {
    const { root, work } = await workspace();
    await withPostgres(work, bin!, async ({ admin, url, runtime }) => {
      await declarations(root, url);
      await admin.query(`
          GRANT USAGE ON SCHEMA srijika_data,srijika_meta TO orders_runtime;
          GRANT SELECT ON srijika_meta.migrations TO orders_runtime;
          GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA srijika_data TO orders_runtime;
       `);
      await execute(work, root, runtime);
    });
  },
  480000,
);

const checks = {
  'modules/business.rs': String.raw`use super::{inventory,owner,reporting,settings,Fault,Param,Result,Transaction};
mod movements;
mod sales;
pub async fn check(tx:&mut dyn Transaction)->Result<()>{
    let user=&owner();
    tx.execute("INSERT INTO srijika_data.accounts(id,username,active,owner,verifier)
        VALUES($1,'owner',1,1,'unused')",&[Param::Uuid(user.id.clone())]).await?;
    let mut guest=user.clone();
    guest.owner=false;
    assert_eq!(settings::read(tx,&guest).await,Err(Fault::Denied));
    assert_eq!(settings::read(tx,user).await?["theme"],"light");
    for (name,value) in [("theme","blue"),("logo","//bad"),("logo","https://a@b/"),("palette","#ZZZZZZ")]{
        assert_eq!(settings::save(tx,user,name,value).await,Err(Fault::Invalid));
    }
    settings::save(tx,user,"theme","dark").await?;
    settings::save(tx,user,"name","Rosa's").await?;
    assert_eq!(settings::read(tx,user).await?["theme"],"dark");
    sales::check(tx).await?;
    movements::check(tx).await
}
`,
  'modules/business/sales.rs': String.raw`use super::{reporting,owner,Fault,Result,Transaction};
pub async fn check(tx:&mut dyn Transaction)->Result<()>{
    let user=&owner();
    let sale=|ticket,currency,amount|reporting::Sale {
        ticket,department:"desk",currency,category:"meal",amount,
        occurred:"2026-01-01T12:00:00Z".parse().unwrap(),
    };
    for row in [sale("a","INR",i32::MAX),sale("b","INR",10),sale("c","INR",-3),sale("d","USD",9)]{
        reporting::post(tx,user,row).await?;
    }
    assert_eq!(reporting::total(tx,user,"desk","INR").await?,2147483654);
    assert_eq!(reporting::total(tx,user,"desk' OR true","INR").await?,0);
    assert_eq!(reporting::total(tx,user,"desk","inr").await,Err(Fault::Invalid));
    Ok(())
}
`,
  'modules/business/movements.rs': String.raw`use super::{inventory,owner,Fault,Result,Transaction};
pub async fn check(tx:&mut dyn Transaction)->Result<()>{
    let user=&owner();
    tx.execute("INSERT INTO srijika_data.stock_units(name,places) VALUES('g',0)",&[]).await?;
    tx.execute("INSERT INTO srijika_data.stock_locations(name) VALUES('one'),('two')",&[]).await?;
    tx.execute("INSERT INTO srijika_data.stock_items(sku,unit,minimum) VALUES('rice','g',1)",&[]).await?;
    let movement=|ticket,delta|inventory::Movement{ticket,sku:"rice",location:"one",delta};
    let id=inventory::apply(tx,user,movement("a",10)).await?;
    assert_eq!(inventory::apply(tx,user,movement("a",10)).await?,id);
    assert_eq!(inventory::apply(tx,user,movement("a",11)).await,Err(Fault::Unique));
    assert_eq!(inventory::apply(tx,user,movement("b",-11)).await,Err(Fault::Check));
    inventory::apply(tx,user,movement("b",-6)).await?;
    assert_eq!(inventory::balance(tx,user,"rice","one").await?,4);
    tx.execute("INSERT INTO srijika_data.stock_moves
        (ticket,actor,sku,kind,location,other,amount,details,created)
        VALUES('c','owner','rice','transfer','one','two',-2,'[]','2026')",&[]).await?;
    assert_eq!(inventory::balance(tx,user,"rice","two").await?,2);
    assert_eq!(inventory::balance(tx,user,"rice","one").await?,2);
    Ok(())
}
`,
  'modules/storage/objects.rs': String.raw`use super::super::{files,Mutex,Result,Uuid};
#[derive(Default)]
pub(super) struct Store(pub(super) Mutex<Vec<String>>);
impl files::Storage for Store{
    fn create(&self,key:&str,bytes:&[u8])->Result<()>{
        assert_eq!(bytes,b"ok");
        assert!(Uuid::parse_str(key).is_ok());
        self.0.lock().unwrap().push(key.into());
        Ok(())
    }
    fn delete(&self,key:&str)->Result<()>{
        self.0.lock().unwrap().retain(|k|k!=key);
        Ok(())
    }
}
`,
  'modules/storage.rs': String.raw`use super::{files,owner,Arc,Database,Fault,Local,Result};
mod rollback;
mod objects;
use objects::Store;
pub async fn check(db:&Local)->Result<()>{
    let objects=Arc::new(Store::default());
    rollback::check(db,objects.clone()).await?;
    db.transaction(move|tx|Box::pin(async move{
        let pending=&files::Pending::default();
        let store=objects.as_ref();
        assert_eq!(files::store(tx,&owner(),store,pending,"image/png",b"bad").await,Err(Fault::Invalid));
        let id=files::store(tx,&owner(),store,pending,"text/plain",b"ok").await?;
        let info=files::metadata(tx,&owner(),id).await?;
        assert_eq!(info["published"],0);
        assert!(!info.contains_key("object_key"));
        Ok(())
    })).await
}
`,
  'modules/storage/rollback.rs': String.raw`use super::{files,owner,Arc,Database,Fault,Local,Result,Store};
pub async fn check(db:&Local,objects:Arc<Store>)->Result<()>{
    let store=objects.clone();
    let rollback=files::Pending::default();
    let copy=rollback.clone();
    let failed=db.transaction(move|tx|Box::pin(async move{
        files::store(tx,&owner(),store.as_ref(),&copy,"text/plain",b"ok").await?;
        Err::<(),_>(Fault::Cancelled)
    })).await;
    assert_eq!(failed,Err(Fault::Cancelled));
    assert_eq!(objects.0.lock().unwrap().len(),1);
    rollback.discard(objects.as_ref())?;
    assert!(objects.0.lock().unwrap().is_empty());
    db.transaction(|tx|Box::pin(async move{
        assert!(tx.query("SELECT id FROM srijika_data.uploads",&[]).await?.is_empty());
        Ok(())
    })).await
}
`,
  'modules/delivery.rs': String.raw`use super::{notifications,owner,Arc,Database,Fault,Local,Mutex,Result,Uuid};
mod queue;
mod failures;
#[derive(Default)]
struct SendLog(Mutex<Vec<String>>);
impl notifications::Delivery for SendLog{
    fn send(&self,to:&str,message:&str,id:&str)->Result<()>{
        assert_eq!(to,owner().id);
        assert_eq!(message,"ready");
        self.0.lock().unwrap().push(id.into());
        if self.0.lock().unwrap().len()==1 {return Err(Fault::Unavailable);}
        Ok(())
    }
}
pub async fn check(db:&Local)->Result<()>{
    failures::check(db).await?;
    let (id,unsubscribed)=db.transaction(|tx|Box::pin(queue::start(tx))).await?;
    let log=Arc::new(SendLog::default());
    for state in ["queued","sent","idle"]{
        assert_eq!(notifications::deliver(db,&owner(),id,log.clone()).await?,state);
    }
    let before=log.0.lock().unwrap().clone();
    assert_eq!(before,vec![id.to_string();2]);
    db.transaction(|tx|Box::pin(queue::stop(tx))).await?;
    assert_eq!(notifications::deliver(db,&owner(),unsubscribed,log.clone()).await?,"skipped");
    assert_eq!(*log.0.lock().unwrap(),before);
    Ok(())
}
`,
  'modules/delivery/failures.rs': String.raw`use super::{notifications,owner,Arc,Database,Fault,Local,Result,Uuid};
struct Offline;
impl notifications::Delivery for Offline{
    fn send(&self,_:&str,_:&str,_:&str)->Result<()>{Err(Fault::Unavailable)}
}
pub async fn check(db:&Local)->Result<()>{
    let id=db.transaction(|tx|Box::pin(async move{
        let to=Uuid::parse_str(&owner().id).unwrap();
        let long="a".repeat(513);
        assert_eq!(notifications::enqueue(tx,&owner(),to,"item",&long).await,Err(Fault::Invalid));
        notifications::enqueue(tx,&owner(),to,"failed","retry").await
    })).await?.unwrap();
    for state in ["queued","queued","failed","idle"]{
        assert_eq!(notifications::deliver(db,&owner(),id,Arc::new(Offline)).await?,state);
    }
    Ok(())
}
`,
  'modules/delivery/queue.rs': String.raw`use super::{notifications,owner,Fault,Result,Uuid};
use srijika_storage::{Param,Transaction};
pub async fn start(tx:&mut dyn Transaction)->Result<(Uuid,Uuid)>{
    let user=&owner();
    let id=Uuid::parse_str(&user.id).unwrap();
    let saved=notifications::enqueue(tx,user,id,"first","ready").await?.unwrap();
    assert_eq!(notifications::enqueue(tx,user,id,"first","ready").await?,Some(saved));
    assert_eq!(notifications::enqueue(tx,user,id,"first","other").await,Err(Fault::Unique));
    let skipped=notifications::enqueue(tx,user,id,"next","ready").await?.unwrap();
    Ok((saved,skipped))
}
pub async fn stop(tx:&mut dyn Transaction)->Result<()>{
    let id=owner().id;
    tx.execute("INSERT INTO srijika_data.subscriptions(account,enabled) VALUES($1,0)",&[Param::Uuid(id)]).await?;
    let uuid=Uuid::parse_str(&owner().id).unwrap();
    assert_eq!(notifications::enqueue(tx,&owner(),uuid,"last","ready").await?,None);
    Ok(())
}
`,
  'modules/main.rs': String.raw`use srijika_identity::User;
use srijika_orders::modules::{file_upload as files,inventory,notifications,reporting,settings};
use srijika_sqlite::Local;
use srijika_storage::{Database,Fault,Param,Result,Transaction};
use std::{path::Path,sync::{Arc,Mutex}};
use uuid::Uuid;
mod business;
mod storage;
mod delivery;
fn owner()->User {
    User{id:"12345678-1234-4134-8123-123456789abc".into(),username:"owner".into(),owner:true}
}

#[tokio::test]
async fn operations()->Result<()>{
    let db=Local::open(&std::fs::canonicalize(Path::new(".")).unwrap(),Default::default())?;
    db.transaction(|tx|Box::pin(business::check(tx))).await?;
    storage::check(&db).await?;
    delivery::check(&db).await?;
    db.transaction(|tx|Box::pin(async move {
        tx.execute("UPDATE srijika_data.accounts SET active=0",&[]).await?;
        assert_eq!(settings::read(tx,&owner()).await,Err(Fault::Denied));
        Ok(())
    })).await?;
    db.close();
    Ok(())
}
`,
};
