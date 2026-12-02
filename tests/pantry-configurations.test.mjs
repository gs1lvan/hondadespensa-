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

const noticeSource=js.slice(js.indexOf('let pantryReadyDialog=null;'),js.indexOf('async function openPantry('));
const creationSource=js.slice(js.indexOf(' async function createPantry(icono,nombre,button){'),js.indexOf(' pantryChooser.append(create,dialog);'));
test('crear una despensa pide todos los alimentos y muestra Siguiente al terminar, sin duplicar el alta',async()=>{
 const calls=[],pantries=[],account={user:{id:'u1'}},button={dataset:{}};
 let finish;
 const scope={
  session:account,creating:false,dialog:{open:true,close(){this.open=false;}},notice:{hidden:false},
  iconOptions:{},cancel:{},next:{},feedback:{hidden:true},status:{},
  loading:{querySelector:()=>({textContent:'Creando despensa'})},
  freshCatalogGroups:{Frutas:['Manzana','Pera'],Huevos:['Huevos de gallina']},suggestedCategoryIcon:()=> '🍎',
  availablePantries:pantries,activePantry:null,
  db:{rpc(name,params){calls.push({name,params});return new Promise(resolve=>{finish=resolve;});}},
  openPantry:async pantry=>{scope.activePantry=pantry;return true;},
  showPantryReadyNotice:(pantry,current)=>calls.push({notice:pantry,account:current})
 };
 const create=new Function('scope','with(scope){'+creationSource+';return createPantry;}')(scope);
 const pending=create('camper','Camper',button);
 await create('camper','Camper',button);
 assert.equal(calls.length,1);
 assert.equal(calls[0].name,'crear_despensa_personal');
 assert.equal(calls[0].params.p_cargar_catalogo,true);
 assert.deepEqual(calls[0].params.p_frescos.map(food=>food.nombre),['Manzana','Pera','Huevos de gallina']);
 assert.equal(scope.next.disabled,true);
 finish({data:'pantry-new',error:null});await pending;
 assert.equal(pantries.length,1);
 assert.equal(calls[1].notice.id,'pantry-new');
 assert.equal(calls[1].account,account);
});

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
