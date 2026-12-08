// Lightweight route-shell fixture when a complete workspace build cannot run locally.
// From the frontend repository root:
// SHELL_COMPONENT=yes DIST=/tmp/vision-lite node apps/web-antd/tests/plugin-vision-component-build.mjs
// SHELL_COMPONENT=yes DIST=/tmp/vision-lite node apps/web-antd/tests/plugin-vision-integrated-browser.mjs
// The workspace's real Drawer and Page are bundled; auth/request/login/bootstrap are fixtures.
import {build} from 'vite';
import vue from '@vitejs/plugin-vue';
import {resolve} from 'node:path';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
const app=resolve('apps/web-antd');
const checkout=resolve('.');
const root=process.env.VBEN_TEST_DEPENDENCY_ROOT??checkout;
const out=process.env.DIST;
if(!out)throw Error('Set DIST to a dedicated output directory.');
if(root!==checkout){
  for(const file of [
    'packages/@core/ui-kit/popup-ui/src/drawer/use-drawer.ts',
    'packages/@core/ui-kit/popup-ui/src/drawer/drawer.vue',
    'packages/effects/common-ui/src/components/page/page.vue',
  ]){
    const expected=await readFile(resolve(checkout,file));
    if(!expected.equals(await readFile(resolve(root,file))))throw Error('Fixture dependencies do not match the candidate: '+file);
  }
}
const aliases={
 '#/api/request':'virtual:fixture-request',
 '#/locales':'virtual:fixture-locale',
 '@vben/stores':'virtual:fixture-auth',
 '@vben/hooks':'virtual:fixture-app',
 '@vben/common-ui':'virtual:real-drawer-page',
};
const result=await build({
 configFile:false,root:app,logLevel:'warn',
 define:{'process.env.NODE_ENV':JSON.stringify('production')},
 resolve:{alias:{...aliases,'#':app+'/src'},dedupe:['vue']},
 plugins:[vue(),{name:'integrated-planning-harness',enforce:'pre',
 resolveId(id){if(id.endsWith('/fixture-entry'))return '\0entry'; return id.startsWith('virtual:')?'\0'+id:null;},
 load(id){
 if(id==='\0entry'&&process.env.SHELL_COMPONENT==='yes')return `import {createApp,h} from 'vue';import {createRouter,createWebHashHistory,RouterView} from 'vue-router';import Tasks from '${app}/src/views/vision/synthetic/tasks.vue';import Plugins from '${app}/src/views/vision/synthetic/plugins.vue';const router=createRouter({history:createWebHashHistory(),routes:[{path:'/synthetic-vision/tasks',component:Tasks},{path:'/synthetic-vision/plugins',component:Plugins}]});createApp({render:()=>h(RouterView)}).use(router).mount('#app');`;
 if(id==='\0entry')return `import {createApp} from 'vue';import Workbench from '${app}/src/views/vision/plugin-plans/PluginVisionPlanningPane.vue';createApp(Workbench).mount('#app');`;
 if(id==='\0virtual:real-drawer-page')return `export {useVbenDrawer} from '${root}/packages/@core/ui-kit/popup-ui/src/drawer/use-drawer.ts';export {default as Page} from '${root}/packages/effects/common-ui/src/components/page/page.vue';`;
 if(id==='\0virtual:fixture-auth')return 'export const useAccessStore=()=>({accessToken:"synthetic.fixture.only"});';
 if(id==='\0virtual:fixture-app')return 'export const useAppConfig=()=>({apiURL:"/api"});';
 if(id==='\0virtual:fixture-locale')return 'export const $t=(key)=>key;';
 if(id==='\0virtual:fixture-request')return `export const requestClient={get:async(path,options)=>{const url=new URL('/api'+path,location.origin);for(const [k,v] of Object.entries(options?.params??{})){if(v!==undefined)url.searchParams.set(k,v);}const res=await fetch(url,{signal:options?.signal,headers:{Authorization:'Bearer synthetic.fixture.only'}});return (await res.json()).data;}};export const baseRequestClient=requestClient;export async function requestWithErrorMeta(path,options){const res=await fetch('/api'+path,{method:options.method});if(!res.ok)throw {meta:{httpStatus:res.status}};return (await res.json()).data;}export const toApiRequestErrorMeta=()=>({});`;
 return null;}
 }],
 build:{write:false,minify:false,lib:{entry:'fixture-entry',formats:['es'],fileName:'fixture'}},
});
const output=(Array.isArray(result)?result[0]:result).output;
await mkdir(out,{recursive:true});
for(const item of output)await writeFile(out+'/'+item.fileName,item.type==='chunk'?item.code:item.source);
const js=output.find(item=>item.type==='chunk'&&item.isEntry);
const css=output.find(item=>item.fileName.endsWith('.css'));
await writeFile(out+'/index.html',`<!doctype html><meta name="viewport" content="width=device-width"> ${css?`<link rel="stylesheet" href="/${css.fileName}">`:''}<div id="app"></div><script type="module" src="/${js.fileName}"></script>`);
console.log(out,output.map(x=>x.fileName));
