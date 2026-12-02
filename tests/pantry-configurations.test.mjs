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

const workflowSource=js.slice(js.indexOf('function mountPantryCreation(){'),js.indexOf('async function openPantry('));
function workflowFixture(){
 class Element{
  constructor(){this.children=[];this.nodes=new Map();this.events=new Map();this.attributes={};this.dataset={};this.open=false;this.opens=0;this.closes=0;}
  set innerHTML(html){this.html=html;const message=html.match(/<p id="pantry-create-notice">([^<]+)<\/p>/);if(message)this.querySelector('#pantry-create-notice').textContent=message[1];}
  querySelector(selector){if(!this.nodes.has(selector))this.nodes.set(selector,new Element());return this.nodes.get(selector);}
  append(...children){this.children.push(...children);}
  setAttribute(name,value){this.attributes[name]=value;}
  removeAttribute(name){delete this.attributes[name];}
  addEventListener(name,fn){this.events.set(name,fn);}
  showModal(){this.open=true;this.opens++;}
  close(){this.open=false;this.closes++;}
  focus(){this.focused=true;}
 }
 const account={user:{id:'u1'}},calls=[],loads=[],loadResults=[];let finish;
 const scope={
  session:account,activePantry:null,pantryCreationDialog:null,availablePantries:[],
  document:{body:new Element(),createElement:()=>new Element()},
  pantryIcons:[['casa','Casa','casa.png'],['camper','Camper','camper.png']],pantrySystemKey:pantry=>pantry.icono,folded,
  freshCatalogGroups:{Frutas:['Manzana','Pera'],Huevos:['Huevos de gallina']},suggestedCategoryIcon:()=> '🍎',
  db:{rpc(name,params){calls.push({name,params});return new Promise(resolve=>{finish=resolve;});}},
  openPantry:async pantry=>{loads.push(pantry);scope.activePantry=pantry;return loadResults.length?loadResults.shift():true;}
 };
 const create=new Function('scope','with(scope){'+workflowSource+';return mountPantryCreation();}')(scope);
 const dialog=scope.pantryCreationDialog;
 const choose=()=>dialog.querySelector('fieldset').children[1].onclick();
 const next=()=>dialog.querySelector('.pantry-create-continue').onclick();
 return {scope,create,dialog,choose,next,calls,loads,loadResults,finish:result=>finish(result)};
}

test('la creación avanza en una sola ventana y solo se cierra al pulsar Siguiente',async()=>{
 const f=workflowFixture();f.create.onclick();
 assert.equal(f.dialog.dataset.step,'choose');
 f.choose();assert.equal(f.dialog.dataset.step,'notice');
 const pending=f.next();
 assert.equal(f.dialog.dataset.step,'creating');
 assert.equal(f.dialog.querySelector('.pantry-create-notice').hidden,true);
 assert.equal(f.dialog.querySelector('.pantry-create-progress').hidden,false);
 await f.next();assert.equal(f.calls.length,1,'El doble clic no repite el alta');
 assert.equal(f.calls[0].name,'crear_despensa_personal');
 assert.equal(f.calls[0].params.p_cargar_catalogo,true);
 assert.deepEqual(f.calls[0].params.p_frescos.map(food=>food.nombre),['Manzana','Pera','Huevos de gallina']);
 f.finish({data:'pantry-new',error:null});await pending;
 assert.equal(f.dialog.dataset.step,'ready');
 assert.equal(f.dialog.querySelector('.pantry-create-continue').textContent,'Siguiente');
 assert.equal(f.dialog.opens,1);assert.equal(f.dialog.closes,0);
 assert.equal(f.scope.document.body.children.length,1,'No se crea una segunda modal');
 let prevented=false;
 f.dialog.events.get('cancel')({preventDefault(){prevented=true;}});
 assert.equal(prevented,true);assert.equal(f.dialog.open,true);
 f.next();assert.equal(f.dialog.closes,1);assert.equal(f.dialog.open,false);
});

test('cancelar antes de crear permite reiniciar la secuencia sin escribir datos',()=>{
 const f=workflowFixture();f.create.onclick();f.choose();
 f.dialog.querySelector('.pantry-create-close').onclick();
 assert.equal(f.dialog.open,false);assert.equal(f.calls.length,0);
 f.create.onclick();assert.equal(f.dialog.dataset.step,'choose');
 assert.equal(f.dialog.querySelector('fieldset').hidden,false);
 assert.equal(f.scope.availablePantries.length,0);
});

test('un error de alta vuelve al aviso y permite reintentar en la misma ventana',async()=>{
 const f=workflowFixture();f.create.onclick();f.choose();
 const pending=f.next();f.finish({error:new Error('Prueba')});await pending;
 assert.equal(f.dialog.dataset.step,'notice');
 assert.equal(f.dialog.querySelector('[role="alert"]').hidden,false);
 assert.equal(f.dialog.opens,1);assert.equal(f.dialog.closes,0);
 const retry=f.next();f.finish({data:'pantry-retry',error:null});await retry;
 assert.equal(f.scope.availablePantries.length,1);assert.equal(f.dialog.dataset.step,'ready');
});

test('reintentar una carga fallida abre la despensa ya creada sin duplicarla',async()=>{
 const f=workflowFixture();f.loadResults.push(false,true);f.create.onclick();f.choose();
 const pending=f.next();f.finish({data:'pantry-created',error:null});await pending;
 assert.equal(f.dialog.dataset.step,'load-error');
 assert.equal(f.dialog.querySelector('.pantry-create-continue').textContent,'Reintentar');
 await f.next();
 assert.equal(f.dialog.dataset.step,'ready');assert.equal(f.calls.length,1);
 assert.equal(f.loads.length,2);assert.equal(f.scope.availablePantries.length,1);
 assert.equal(f.loads[0],f.loads[1]);assert.equal(f.dialog.opens,1);assert.equal(f.dialog.closes,0);
});

test('el cambio de sesión durante el alta no reabre ni actualiza la secuencia anterior',async()=>{
 const f=workflowFixture();f.create.onclick();f.choose();const pending=f.next();
 f.scope.session={user:{id:'other'}};f.dialog.close();
 f.finish({data:'created-before-signout',error:null});await pending;
 assert.equal(f.scope.availablePantries.length,0);assert.equal(f.loads.length,0);
 assert.equal(f.dialog.open,false);assert.equal(f.dialog.opens,1);
});
