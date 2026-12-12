import { type ModuleDefinition, text, unique, integer } from './definition.js';
export const definition: ModuleDefinition = {
  name: 'inventory',
  version: 1,
  depends: ['roles'],
  resources: {
    stock_units: { name: unique, places: integer },
    stock_locations: { name: unique },
    stock_items: {
      sku: unique,
      unit: { ...text, references: 'stock_units.name' },
      minimum: integer,
    },
    stock_moves: {
      ticket: unique,
      actor: text,
      sku: { ...text, references: 'stock_items.sku' },
      kind: text,
      location: { ...text, references: 'stock_locations.name' },
      other: { ...text, required: false, references: 'stock_locations.name' },
      amount: integer,
      original: { ...unique, required: false },
      details: text,
      created: text,
    },
  },
  files: {
    'units.ts': String.raw`import {ensure} from '../input.ts';
export function quantity(value:unknown,places:number){
  ensure(typeof value==='string' && value.length<=24 && /^(0|[1-9]\d*)(\.\d+)?$/.test(value));
  const [whole,fraction='']=value.split('.');
  ensure(fraction.length<=places,400,'Quantity exceeds unit precision.');
  const amount=Number(whole+fraction.padEnd(places,'0'));
  ensure(Number.isSafeInteger(amount)&&amount<=2147483647);
  return amount;
}
export function display(amount:number,places:number){
  const value=Math.abs(amount).toString().padStart(places+1,'0');
  const sign=amount<0?'-':'';
  return sign+(places?value.slice(0,-places)+'.'+value.slice(-places):value);
}
`,
    'catalog.ts': String.raw`import { first, put } from '../db.ts';
import { ensure, number, text, owner } from '../input.ts';
import type {Context,DB} from '../types.ts';
import {quantity} from './units.ts';
export type Item={sku:string;unit:string;minimum:number};
export async function precision(db:DB,name:string){
  const unit=await first<{places:number}>(db,'stock_units','name',name);
  ensure(unit,404,'Unknown unit.');return unit.places;
}
export async function item(db:DB,sku:string){
  const row=await first<Item>(db,'stock_items','sku',sku);
  ensure(row,404,'Unknown SKU.');
  return {...row,places:await precision(db,row.unit)};
}
export async function create(c:Context,kind:'item'|'unit'|'location'){
  owner(c);
  const table='stock_'+kind+'s';
  const key=kind==='item'?'sku':'name', name=text(c.body,key);
  ensure(!await first(c.db,table,key,name),409,'Already registered.');
  const data:Record<string,unknown>={[key]:name};
  if(kind==='unit')data.places=number(c.body,'places',0,6);
  if(kind==='item'){
    const unit=text(c.body,'unit');data.unit=unit;
    data.minimum=quantity(c.body.minimum??'0',await precision(c.db,unit));
  }
  c.target=await put(c.db,table,data);return {id:c.target,...data};
}
`,
    'balance.ts': String.raw`import { rows, first } from '../db.ts';
import { ensure,requireAccess } from '../input.ts';
import type { DB,Context } from '../types.ts';
export type Move={id:string;ticket:string;sku:string;actor:string;kind:string;location:string;other:string|null;
  amount:number;original:string|null;created:string;details:string};
export type Balance={sku:string;location:string;quantity:string;unit:string;low:boolean};
export interface LowStock {ticket:string;sku:string;location:string;remaining:number}
type Listener=(db:DB,event:LowStock)=>Promise<void>;
let listener:Listener|undefined;
export function onLowStock(callback:Listener){listener=callback;}
export async function emit(db:DB,event:LowStock){await listener?.(db,event);}
export async function access(c:Context,location:string,write:boolean){
  const actor=await requireAccess(c,write?'inventory.write':'inventory.read',location);
  ensure(await first(c.db,'stock_locations','name',location),404,'Unknown location.');
  return actor.id;
}
export async function ledger(db:DB,sku:string,location:string){
  const sql='WHERE sku=$1 AND (location=$2 OR other=$2) ORDER BY created,id';
  return rows<Move>(db,'stock_moves',sql,[sku,location]);
}
export async function balance(db:DB,sku:string,location:string){
  const moves=await ledger(db,sku,location);
  return moves.reduce((sum,m)=>sum+(m.location===location?m.amount:-m.amount),0);
}
`,
    'intent.ts': String.raw`import { first } from '../db.ts';
import { ensure,text } from '../input.ts';
import type { Context } from '../types.ts';
import { quantity } from './units.ts';
import {access,balance,type Move} from './balance.ts';
import {item} from './catalog.ts';
export type Kind='receipt'|'consume'|'count'|'transfer'|'reverse';
export async function intent(c:Context,kind:Kind){
  const ticket=text(c.body,'ticket');
  const original=kind==='reverse'?text(c.body,'original'):null;
  const prior=original?await first<Move>(c.db,'stock_moves','ticket',original):undefined;
  ensure(!original||prior&&prior.kind!=='reverse',409,'Invalid reversal.');
  const sku=prior?.sku??text(c.body,'sku');
  const location=prior?.location??text(c.body,'location');
  const other=prior?.other??(kind==='transfer'?text(c.body,'other'):null);
  const actor=await access(c,location,true);
  ensure(location!==other);
  if(other)await access(c,other,true);
  const product=await item(c.db,sku);
  const amount=prior?-prior.amount:quantity(c.body.quantity,product.places);
  ensure(prior||kind==='count'||amount>0);
  const details=JSON.stringify([kind,actor,sku,location,other,amount,original]);
  const current=await balance(c.db,sku,location);
  const delta=kind==='count'?amount-current:['consume','transfer'].includes(kind)?-amount:amount;
  return {product,current,row:{ticket,actor,kind,sku,location,other,amount:delta,original,details,created:new Date().toISOString()}};
}
`,
    'write.ts': String.raw`import type { Context } from '../types.ts';
import {first,put} from '../db.ts';
import {ensure} from '../input.ts';
import {intent,type Kind} from './intent.ts';
import {balance,emit,type Move} from './balance.ts';
export async function write(c:Context,kind:Kind){
  const {product,current,row}=await intent(c,kind);
  const {ticket,location,other,amount,sku,original}=row;
  const previous=await first<Move>(c.db,'stock_moves','ticket',ticket);
  if(previous){ensure(previous.details===row.details,409,'Ticket conflict.');return {id:previous.id};}
  ensure(!original||!await first(c.db,'stock_moves','original',original),409,'Already reversed.');
  const check=(n:number)=>ensure(n>=0&&n<=2147483647,409,'Insufficient stock or balance overflow.');
  check(current+amount);
  const target=other?await balance(c.db,sku,other):0;
  if(other)check(target-amount);
  c.target=await put(c.db,'stock_moves',row);
  const low=async (place:string,before:number,remaining:number)=>{
    if(before>product.minimum&&remaining<=product.minimum)
      await emit(c.db,{ticket,sku,location:place,remaining});
  };
  await low(location,current,current+amount);
  if(other)await low(other,target,target-amount);
  return {id:c.target};
}
`,
    'index.ts': String.raw`import { text } from '../input.ts';
import type { Routes,Context } from '../types.ts';
import { create, item } from './catalog.ts';
import { write } from './write.ts';
import { access,balance,ledger,type Balance } from './balance.ts';
import { display } from './units.ts';
async function read(c:Context,detail=false){
  const sku=text(c.body,'sku'),location=text(c.body,'location');
  await access(c,location,false);
  const product=await item(c.db,sku);
  const format=(amount:number)=>display(amount,product.places);
  if(detail)return (await ledger(c.db,sku,location)).map(m=>({
    ticket:m.ticket,kind:m.kind,original:m.original,created:m.created,
    delta:format(m.location===location?m.amount:-m.amount)
  }));
  const amount=await balance(c.db,sku,location);
  return {sku,location,quantity:format(amount),unit:product.unit,low:amount<=product.minimum} satisfies Balance;
}
export const routes:Routes={
 'POST unit':c=>create(c,'unit'), 'POST item':c=>create(c,'item'), 'POST location':c=>create(c,'location'),
 'POST receipt':c=>write(c,'receipt'),'POST consume':c=>write(c,'consume'),
 'POST transfer':c=>write(c,'transfer'),'POST count':c=>write(c,'count'),
 'POST reverse':c=>write(c,'reverse'),
 'GET balance':c=>read(c),'GET ledger':c=>read(c,true)
};
`,
  },
};
