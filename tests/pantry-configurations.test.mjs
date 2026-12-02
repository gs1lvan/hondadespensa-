import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const js=readFileSync(new URL('../app.js',import.meta.url),'utf8');
const functions=js.slice(js.indexOf('function normalizePantryConfiguration('),js.indexOf("$('loadPantryConfiguration').onclick="));
const make=new Function('scope','with(scope){'+functions+';return {normalizePantryConfiguration,applyPantryConfiguration};}');
const folded=value=>value.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase();
const configuration={version:1,secos:[{nombre:'Conservas',icono:'🥫',alimentos:['Atún','Maíz']}],frescos:[
 {nombre:'Frutas',icono:'🍎',alimentos:['Manzana']},{nombre:'Verduras',icono:'🥬',alimentos:[]}
]};

function fixture(){
 const categories=[{id:'c1',nombre:'Conservas',despensa_id:'p1'}];
 const foods=[{id:'f1',nombre:'Atún',categoria:'Conservas',categoria_id:'c1',disponible:true,despensa_id:'p1'},
  {id:'f2',nombre:'Arroz',categoria:'Otra',categoria_id:'other',disponible:true,despensa_id:'p2'}];
 const mutations=[],elements=new Map();let sequence=10,failFoods=false,sessionChange=false;
 const scope={
  folded,categoryIdentity:value=>folded(value).trim(),suggestedCategoryIcon:()=> '🧺',
  activePantry:{id:'p1'},session:{user:{id:'u1'}},adminMode:true,isAdministrator:()=>true,
  busy:false,categoryMutation:false,pendingCategoryAvailability:null,pendingFoodAvailability:new Map(),
  loadingPantryConfiguration:false,savingCatalog:false,catalogSchemaAvailable:true,
  savedCatalogStatus:{textContent:''},syncConfigurationControls:()=>{},refresh:async()=>{},
  $:id=>{if(!elements.has(id))elements.set(id,{});return elements.get(id);},
  readPantryCategoriesPage:async()=>({data:structuredClone(categories.filter(row=>row.despensa_id==='p1')),error:null}),
  readPantryCatalogRows:async read=>{const result=await read(0);if(result.error)throw result.error;return result.data;},
  db:{from(table){
   const filters={},state={rows:null,single:false,range:null};
   const query={
    select(){return query;},eq(key,value){filters[key]=value;return query;},order(){return query;},
    range(start,end){state.range=[start,end];return query;},single(){state.single=true;return query;},
    insert(rows){state.rows=Array.isArray(rows)?rows:[rows];return query;},
    then(resolve,reject){
     let rows=table==='alimentos'?foods:categories;
     if(state.rows){
      mutations.push({table,rows:structuredClone(state.rows)});
      if(table==='alimentos'&&failFoods){failFoods=false;return Promise.resolve({error:new Error('Prueba de red')}).then(resolve,reject);}
      const created=state.rows.map(row=>({id:'new-'+sequence++,...row}));
      rows.push(...created);rows=created;
     }else rows=rows.filter(row=>Object.entries(filters).every(([key,value])=>row[key]===value));
     if(state.range)rows=rows.slice(state.range[0],state.range[1]+1);
     if(sessionChange){sessionChange=false;scope.session={user:{id:'another'}};}
     return Promise.resolve({data:structuredClone(state.single?rows[0]:rows),error:null}).then(resolve,reject);
    }
   };return query;
  }}
 };
 return {scope,categories,foods,mutations,...make(scope),failNextFoodInsert:()=>{failFoods=true;},changeSessionOnRead:()=>{sessionChange=true;}};
}

test('validar una configuración rechaza formatos, categorías y alimentos repetidos antes de escribir',async()=>{
 for(const source of [{version:2,secos:[],frescos:[]},{version:1,secos:[],frescos:[]},
  {version:1,secos:[{nombre:'X',alimentos:['Atún','atún']}],frescos:[]},
  {version:1,secos:[{nombre:'X',alimentos:[]}],frescos:[{nombre:'x',alimentos:[]}]}]){
  const f=fixture();
  await f.applyPantryConfiguration(source,'Inválida');
  assert.equal(f.mutations.length,0);
  assert.ok(f.scope.savedCatalogStatus.textContent.length>0);
 }
});

test('cargar añade solo lo que falta y mantiene existencias, otras despensas y categorías vacías',async()=>{
 const f=fixture();
 assert.equal(await f.applyPantryConfiguration(configuration,'Camper'),true);
 assert.equal(f.foods.find(food=>food.id==='f1').disponible,true);
 assert.equal(f.foods.find(food=>food.id==='f2').despensa_id,'p2');
 const added=f.foods.filter(food=>food.id.startsWith('new-'));
 assert.deepEqual(added.map(food=>food.nombre),['Maíz','Manzana']);
 assert.ok(added.every(food=>food.despensa_id==='p1'&&food.disponible===false));
 assert.ok(f.categories.some(category=>category.nombre==='Verduras'&&category.grupo_catalogo==='frescos'));
 const mutations=f.mutations.length;
 await f.applyPantryConfiguration(configuration,'Camper');
 assert.equal(f.mutations.length,mutations,'La segunda carga no debe duplicar datos');
 assert.equal(f.scope.busy,false);assert.equal(f.scope.categoryMutation,false);
 assert.equal(f.scope.$('adminCategoriesPanel').inert,false);
});

test('si cambia la sesión durante la lectura no se modifica ninguna despensa',async()=>{
 const f=fixture();f.changeSessionOnRead();
 await f.applyPantryConfiguration(configuration,'Camper');
 assert.equal(f.mutations.length,0);assert.equal(f.scope.busy,false);
});

test('una carga incompleta se puede reintentar sin duplicar categorías ni cambiar existencias',async()=>{
 const f=fixture();f.failNextFoodInsert();
 await f.applyPantryConfiguration(configuration,'Camper');
 assert.match(f.scope.savedCatalogStatus.textContent,/No se completó la carga/);
 await f.applyPantryConfiguration(configuration,'Camper');
 assert.equal(f.categories.filter(category=>category.nombre==='Conservas').length,1);
 assert.equal(f.foods.filter(food=>food.nombre==='Maíz').length,1);
 assert.equal(f.foods.find(food=>food.id==='f1').disponible,true);
});

test('guardar una configuración incluye también los alimentos que no están marcados',()=>{
 const start=js.indexOf('function buildPersonalCatalog('),end=js.indexOf('function downloadPersonalCatalog(',start);
 const build=new Function('scope','with(scope){'+js.slice(start,end)+';return buildPersonalCatalog;}')({
  orderedCategories:names=>[...names],isFreshCategory:(name,index)=>index.get(name)?.grupo_catalogo==='frescos',
  esCompare:(a,b)=>a.localeCompare(b,'es'),bareCategory:name=>name,suggestedCategoryIcon:()=> '🧺'
 });
 const source=build([{id:'c1',nombre:'Conservas',icono:'🥫'}],[
  {nombre:'Atún',categoria_id:'c1',disponible:true},{nombre:'Maíz',categoria_id:'c1',disponible:false}
 ]);
 assert.deepEqual(source.secos[0].alimentos,['Atún','Maíz']);
 assert.equal('excluidos' in source.secos[0],false);
 assert.deepEqual(fixture().normalizePantryConfiguration(JSON.parse(JSON.stringify(source))),source);
});

const initializationSource=js.slice(js.indexOf('function initialPantryCategoryRows('),js.indexOf('async function openPantry('));
const makeInitializer=new Function('scope','with(scope){'+initializationSource+';return {initialPantryCategoryRows,initializeEmptyPantryCategories};}');
function emptyPantryFixture(){
 const f=fixture();f.categories.length=0;f.foods.splice(0,1);
 Object.assign(f.scope,{
  initial:{'🥫 Conservas':['Atún'],'Arroz y pasta':['Arroz']},
  catalogRows:[],freshCatalogGroups:{Frutas:['Manzana'],Verduras:['Zanahoria']},
  bareCategory:value=>value.replace(/^[^\p{L}\p{N}]+/u,'').trim()
 });
 return {...f,...makeInitializer(f.scope)};
}

test('una despensa totalmente vacía recibe todas las categorías de secos y frescos sin alimentos',async()=>{
 const f=emptyPantryFixture(),account=f.scope.session;
 assert.equal(await f.initializeEmptyPantryCategories(f.scope.activePantry,account),true);
 assert.deepEqual(f.categories.map(category=>category.nombre),['Conservas','Arroz y pasta','Frutas','Verduras']);
 assert.ok(f.categories.every(category=>category.despensa_id==='p1'));
 assert.deepEqual(f.categories.map(category=>category.grupo_catalogo),['secos','secos','frescos','frescos']);
 assert.ok(f.mutations.every(change=>change.table==='categorias_despensa'),'No insertar alimentos');
 assert.equal(f.foods.filter(food=>food.despensa_id==='p1').length,0);
 assert.equal(await f.initializeEmptyPantryCategories(f.scope.activePantry,account),false);
 assert.equal(f.categories.length,4,'Reabrir la despensa no duplica categorías');
});

test('las categorías iniciales usan el catálogo actual y no repiten nombres de secos y frescos',()=>{
 const f=emptyPantryFixture();
 f.scope.catalogRows=[{categoria:'Bebidas'},{categoria:'Bebidas'},{categoria:'🍎 Frutas'}];
 const rows=f.initialPantryCategoryRows('p1');
 assert.deepEqual(rows.map(category=>category.nombre),['Bebidas','Frutas','Verduras']);
 assert.equal(rows.find(category=>category.nombre==='Frutas').grupo_catalogo,'frescos');
});

test('la inicialización conserva las despensas con categorías o alimentos y respeta cambios de sesión',async()=>{
 for(const existing of ['category','food','session']){
  const f=emptyPantryFixture(),account=f.scope.session;
  if(existing==='category')f.categories.push({id:'c-custom',nombre:'Mi categoría',despensa_id:'p1'});
  if(existing==='food')f.foods.push({id:'f-custom',nombre:'Mi alimento',despensa_id:'p1'});
  if(existing==='session')f.changeSessionOnRead();
  assert.equal(await f.initializeEmptyPantryCategories(f.scope.activePantry,account),false);
  assert.equal(f.mutations.length,0);
 }
});

const noticeSource=js.slice(js.indexOf('let pantryReadyDialog=null;'),js.indexOf('async function openPantry('));
function noticeFixture(){
 const children=[],account={user:{id:'u1'}},pantry={id:'p1'};
 const scope={session:account,activePantry:pantry,document:{
  body:{append:dialog=>children.push(dialog)},
  createElement(){
   const events=new Map(),button={};
   return {
    open:false,returnValue:'',setAttribute(){},querySelector:()=>button,
    addEventListener:(name,handler)=>events.set(name,handler),
    showModal(){this.open=true;},
    close(value=''){this.returnValue=value;this.open=false;events.get('close')();},
    cancel(event){events.get('cancel')(event);},
    remove(){children.splice(children.indexOf(this),1);}
   };
  }
 }};
 const show=new Function('scope','with(scope){'+noticeSource+';return showPantryReadyNotice;}')(scope);
 return {show,scope,children,account,pantry};
}

test('el segundo aviso permanece abierto hasta pulsar Siguiente y se retira al avanzar',async()=>{
 const f=noticeFixture();
 const pending=f.show(f.pantry,f.account);let settled=false;
 pending.then(()=>{settled=true;});
 await Promise.resolve();
 const dialog=f.children[0];
 assert.equal(settled,false);assert.equal(dialog.open,true);
 assert.match(dialog.innerHTML,/>Siguiente<\/button>/);
 let prevented=false;
 dialog.cancel({preventDefault(){prevented=true;}});
 assert.equal(prevented,true);assert.equal(dialog.open,true);
 dialog.querySelector('button').onclick();
 assert.equal(await pending,true);
 assert.equal(f.children.length,0);
});

test('no se muestra un aviso de otra sesión o despensa',async()=>{
 const f=noticeFixture();f.scope.session={user:{id:'other'}};
 assert.equal(await f.show(f.pantry,f.account),false);
 assert.equal(f.children.length,0);
});
