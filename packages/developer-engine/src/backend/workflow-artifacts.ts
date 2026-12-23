import type { PublicContract } from './public-contract.js';

export function workflowTest(contract: PublicContract) {
  const cases = Object.entries(contract.resources).map(([id, resource]) => {
    const key = JSON.stringify(id);
    const names = Object.keys(resource.operations).sort();
    const lines = [
      'test(' + JSON.stringify(id + ' public operations') + ', () => {',
      '  assert.deepEqual(Object.keys(client[' + key + ']).sort(), ' + JSON.stringify(names) + ');',
    ];
    for (const name of names) {
      const op = JSON.stringify(name);
      lines.push(
        '  assert.throws(() => decodeInput(' + key + ', ' + op + ', { unexpected: true }));',
      );
      if (name === 'list')
        lines.push('  assert.deepEqual(decodeInput(' + key + ', "list", {}), {});');
    }
    return [...lines, '});'].join('\n');
  });
  return [
    "import assert from 'node:assert/strict';",
    "import { test } from 'node:test';",
    "import { createClient, decodeInput } from './client.ts';",
    "const client = createClient({baseUrl:'https://example.invalid'});",
    ...cases,
    '',
  ].join('\n');
}

export function workflowAdmin(contract: PublicContract) {
  const forms = Object.fromEntries(
    Object.entries(contract.resources).map(([id, r]) => [
      id,
      {
        operations: Object.keys(r.operations).filter(
          (name) => name === 'create' || name === 'update',
        ),
        fields: Object.entries(r.fields)
          .filter(([, f]) => f.writable)
          .map(([name, f]) => ({ name, type: f.type, required: !f.nullable })),
      },
    ]),
  );
  return (
    "import type { Client } from './client.ts';\n" +
    'type Field = {name:string; type:string; required:boolean};\n' +
    'const forms:Record<string,{operations:string[];fields:Field[]}>=JSON.parse(' +
    JSON.stringify(JSON.stringify(forms)) +
    ');\n' +
    `export function editor<R extends keyof Client & string>(
  resource:R,
  operation:Extract<keyof Client[R],'create'|'update'>,
  initial:Readonly<Record<string,unknown>>,
  save:(input:Record<string,unknown>)=>Promise<void>,
) {
  const spec=forms[resource];
  if(!Object.hasOwn(forms,resource)||!spec?.operations.includes(operation)) throw new Error('Unavailable operation');
  const form=document.createElement('form');
  const container=document.createElement('div');
  form.append(container);
  const controls=spec.fields.map(field=>{
    const label=document.createElement('label');
    label.textContent=field.name.replaceAll('_',' ');
    const input=document.createElement('input');
    input.name=field.name;
    input.required=operation==='create'&&field.required;
    input.type=field.type==='boolean'?'checkbox':field.type==='integer'?'number':'text';
    if(input.type==='checkbox'){input.required=false;input.checked=initial[field.name]===true;}
    else input.value=String(initial[field.name]??'');
    label.append(input);
    container.append(label);
    return {field,input,changed:false};
  });
  for(const entry of controls) entry.input.addEventListener('input',()=>{entry.changed=true;if(entry.field.type!=='boolean') entry.input.required=entry.field.required});
  const button=document.createElement('button');
  button.textContent=operation==='create'?'Create':'Save changes';
  const message=document.createElement('output');
  message.setAttribute('aria-live','polite');
  container.append(button,message);
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    if(button.disabled)return;
    const data:Record<string,unknown>=Object.create(null);
    for(const {field,input,changed} of controls){
      if(operation==='update'&&!changed)continue;
      if(operation==='create'&&!changed&&!field.required&&initial[field.name]==null)continue;
      if(field.required&&field.type!=='boolean'&&!input.value){message.textContent='Complete required fields.';return;}
      data[field.name]=field.type==='boolean'?input.checked:input.value===''?null:field.type==='integer'?input.valueAsNumber:input.value;
    }
    if(!Object.keys(data).length&&operation==='update'){message.textContent='No changes.';return;}
    button.disabled=true;
    try {await save(data);message.textContent='Saved.';}
    catch {message.textContent='Could not save. Check your input and access.';}
    finally {button.disabled=false;}
  });
  return form;
}
`
  );
}
