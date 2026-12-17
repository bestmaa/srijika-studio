import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect, it, onTestFinished } from 'vitest';
import { compileBackend } from '../src/backend/compiler.js';
import { createBackendIR, parseBackendIR, serializeBackendIR } from '../src/backend/ir.js';
import { rustLock, rustManifest } from '../src/backend/rust-cargo.js';
import { rustModels } from '../src/backend/rust-models.js';

function render(extra = '') {
  const directory = 'src/features/orders/';
  const result = compileBackend([
    {
      path: directory + 'orders.resource.ts',
      source: `export default {
      id:'orders', fields:{
        id:{type:'uuid',primary:true},
        type:{type:'boolean',required:true,writable:true},
        total:{type:'integer',required:true,writable:true},
        receipt:{type:'uuid',required:true,writable:true},
        issued:{type:'timestamp',required:true,writable:true},
        parent:{type:'uuid',writable:true},
        paid_at:{type:'timestamp',writable:true},
        memo:{type:'text',writable:true},
        cost:{type:'integer',private:true},
        ${extra}
      },operations:{
        create:{policy:'staff'}, update:{policy:'staff'}, cancel:{policy:'staff'},
        'set-status':{policy:'staff',input:{reason:{type:'text',required:true},attempt:{type:'integer'}}},
      },
    };`,
    },
    ...['set-status', 'cancel'].map((name) => ({
      path: directory + 'operations/' + name + '/' + name + '.action.ts',
      source: '',
    })),
    {
      path: 'src/features/type/type.resource.ts',
      source:
        "export default {id:'type',fields:{id:{type:'uuid',primary:true}},operations:{read:{policy:'reader'}}};",
    },
  ]);
  if (!result.model) throw new Error(JSON.stringify(result.diagnostics));
  const ir = createBackendIR(result.model);
  return rustModels(parseBackendIR(JSON.parse(serializeBackendIR(ir))));
}
const extension = "discount:{type:'integer',writable:true},";

it('emits deterministic typed models and retains wire keys independently of Rust symbols', () => {
  const code = render();
  expect(code).toEqual(render());
  expect(code).toContain('pub mod r_type');
  expect(code).toContain('pub struct Action_set_status');
  expect(code).toContain('("orders", "set-status")');
  expect(code).toContain('pub f_type: bool');
  expect(code).toContain('pub f_cost: Option<i32>');
  expect(code).toContain('pub f_paid_at: super::Input<String>');
  expect(code).not.toContain('"type", "create"');
  expect(code).not.toContain('f_discount');
  expect(render(extension)).toContain('pub f_discount: super::Input<i32>');
});

const tests = String.raw`#![deny(warnings)]
pub mod models;
#[derive(Debug, PartialEq, Eq)]
pub enum Failure { Invalid, Internal }
impl Failure {
    fn invalid() -> Self { Self::Invalid }
    fn internal() -> Self { Self::Internal }
}

#[cfg(test)]
mod tests {
    use super::models::{Input, row, validate, normalize_timestamp, normalize_uuid, r_orders::*};
    use super::Failure;
    use serde_json::{Value, from_value, json, to_value};

    const ID: &str = "deadbeef-0000-4000-8000-abcdef123456";
    const STAMP: &str = "2026-01-01T18:45:30.456Z";
    fn create() -> Value {
        json!({"type":false, "total":i32::MIN, "receipt":ID, "issued":STAMP})
    }
    fn write(name: &str, input: Value) -> Result<Value,Failure> {
        validate("orders", name, input)
    }

    #[test]
    fn preserve_wire_keys_nulls_and_absences() {
        let data: CreateInput = from_value(create()).unwrap();
        assert_eq!(data.f_total, i32::MIN);
        assert!(!data.f_type);
        assert_eq!(data.f_memo, Input::Missing);
        assert_eq!(to_value(data.clone()).unwrap(), create());
        assert_eq!(write("create",create()).unwrap(),create());
        let patch=json!({"memo":null,"type":true,"total":i32::MAX,"paid_at":null});
        let typed: UpdateInput=from_value(patch.clone()).unwrap();
        assert_eq!(typed.f_memo,Input::Null);
        assert_eq!(typed.f_type,Input::Value(true));
        assert_eq!(typed.f_total,Input::Value(i32::MAX));
        assert_eq!(typed.f_parent,Input::Missing);
        assert_eq!(typed.f_paid_at,Input::Null);
        assert_eq!(to_value(typed.clone()).unwrap(),patch);
        assert_eq!(write("update",patch.clone()).unwrap(),patch);
        assert!(to_value(Input::<String>::Missing).is_err());
    }

    #[test]
    fn normalize_uuid_and_timestamp_values() {
        assert_eq!(normalize_uuid(&ID.to_uppercase()).as_deref(),Some(ID));
        assert_eq!(normalize_timestamp(STAMP).as_deref(),Some(STAMP));
        assert_eq!(normalize_timestamp("9999-12-31T23:59:59-01:00"), None);
        let mut data=create();
        data["receipt"]=json!(ID.to_uppercase());
        data["issued"]=json!("2026-01-02T00:15:30.456789+05:30");
        assert_eq!(write("create",data.clone()).unwrap(),create());
        assert_eq!(write("update",data).unwrap(),create());
        let patch=json!({"parent":ID.to_uppercase(),"paid_at":"2026-01-01T18:45:30Z"});
        assert_eq!(write("update",patch).unwrap(),json!({"parent":ID,"paid_at":"2026-01-01T18:45:30.000Z"}));
    }

    #[test]
    fn reject_input_drift() {
        for value in [
            json!({}),json!({"type":null}),json!({"type":1}),
            json!({"total":null}),json!({"total":false}),json!({"total":1.5}),
            json!({"total":2147483648_i64}),json!({"total":-2147483649_i64}),
            json!({"receipt":null}),json!({"parent":ID.replace('-', "")}),
            json!({"parent":format!("urn:uuid:{ID}")}),json!({"receipt":"not-a-uuid"}),
            json!({"issued":null}),json!({"issued":"2026-02-30T12:00:00Z"}),
            json!({"issued":"2026-01-01 12:00:00Z"}),json!({"issued":"2026-01-01T12:00:00"}),
            json!({"paid_at":"2026-01-01T01:00:60Z"}),json!({"paid_at":"bad"}),
            json!({"cost":1}), json!({"extra":1}), json!({"id":ID}),json!([]), Value::Null,
        ] {
            assert_eq!(write("update",value.clone()),Err(Failure::Invalid),"{value}");
        }
        for field in ["type","total","receipt","issued"] {
            let mut data=create();
            data.as_object_mut().unwrap().remove(field);
            assert_eq!(write("create",data),Err(Failure::Invalid));
        }
        assert_eq!(validate("type","create",json!({})),Err(Failure::Invalid));
        assert_eq!(write("unlisted",json!({})),Err(Failure::Invalid));
    }

    #[test]
    fn check_typed_and_unrestricted_actions() {
        let input=json!({"reason":"out","attempt":null});
        let typed: Action_set_status = from_value(input.clone()).unwrap();
        assert_eq!(typed.f_reason,"out");
        assert_eq!(typed.f_attempt,Input::Null);
        assert_eq!(write("set-status",input.clone()).unwrap(),input);
        assert_eq!(write("set-status",json!({"reason":"ok"})).unwrap(),json!({"reason":"ok"}));
        for value in [json!({}), json!({"reason":null}),json!({"reason":"x","extra":false}),json!({"reason":"x","attempt":true})] {
            assert_eq!(write("set-status",value),Err(Failure::Invalid));
        }
        let custom=json!({"custom":[false,42]});
        assert_eq!(write("cancel",custom.clone()).unwrap(),custom);
        assert_eq!(write("cancel",json!([])),Err(Failure::Invalid));
    }

    #[test]
    fn require_full_stored_rows() {
        let mut full=create();
        full["id"]=json!(ID);
        full["cost"]=json!(2);
        for key in ["memo","paid_at","parent"] { full[key]=Value::Null; }
        // EXTRA_COLUMN
        let typed:Row=from_value(full.clone()).unwrap();
        assert_eq!(typed.f_cost,Some(2));
        assert_eq!(typed.f_memo,None);
        assert_eq!(row("orders",full.clone()).unwrap(),full);
        for key in ["memo","paid_at","parent","type","cost"] {
            let mut invalid=full.clone();
            invalid.as_object_mut().unwrap().remove(key);
            assert_eq!(row("orders",invalid),Err(Failure::Internal));
        }
        full["unknown"]=json!("extra");
        assert_eq!(row("orders",full),Err(Failure::Internal));
        assert_eq!(row("type",json!([ID])),Err(Failure::Internal));
    }
}`;

it.skipIf(process.env['SRIJIKA_TEST_RUST'] !== '1')(
  'compiles clean and regenerated Rust models with the service lockfile',
  async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'srijika-models-'));
    onTestFinished(() => rm(cwd, { recursive: true, force: true }));
    const src = join(cwd, 'src');
    await mkdir(src);
    await Promise.all([
      writeFile(join(cwd, 'Cargo.toml'), rustManifest),
      writeFile(join(cwd, 'Cargo.lock'), rustLock),
    ]);
    for (const extra of ['', extension]) {
      const checks = tests.replace(
        '// EXTRA_COLUMN',
        extra
          ? 'full["discount"]=json!(7); assert_eq!(write("update",json!({"discount":1})).unwrap(),json!({"discount":1}));'
          : 'assert_eq!(write("update",json!({"discount":1})),Err(Failure::Invalid));',
      );
      await Promise.all([
        writeFile(join(src, 'lib.rs'), checks),
        writeFile(join(src, 'models.rs'), render(extra)),
      ]);
      const { stdout } = await promisify(execFile)(
        'cargo',
        ['test', '--quiet', '--locked', '--lib', '--target-dir', join(cwd, 'target')],
        {
          cwd,
          timeout: 180000,
        },
      );
      expect(stdout).toContain('5 passed; 0 failed');
    }
  },
  380000,
);
