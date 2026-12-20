const fs=require('fs'),path=require('path'),frontend=process.env.KNOWTERRA_FRONTEND||path.resolve(__dirname,'../..'),deps=frontend+'/node_modules'
async function build(){
const tw=require(deps+'/tailwindcss/dist/lib.js')
const candidates=new (require(deps+'/@tailwindcss/oxide').Scanner)({sources:[{base:path.resolve('src/components/liquid-glass'),pattern:'**/*.{tsx,ts}',negated:false}]}).scan()
const theme=fs.readFileSync(deps+'/tailwindcss/theme.css','utf8')
const utilities=(await tw.compile('@layer theme,utilities; @layer theme {'+theme+'} @layer utilities{@tailwind utilities;} @custom-variant dark (&:is(.dark *));',{base:__dirname})).build(candidates)
const out=require(deps+'/esbuild').buildSync({entryPoints:['src/main.jsx'],nodePaths:[deps],alias:{'@':frontend+'/src',react:deps+'/react','react-dom':deps+'/react-dom',scheduler:deps+'/scheduler'},tsconfigRaw:{compilerOptions:{}},bundle:true,write:false,minify:true,jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'}})
const licenses=['three','react','react-dom','scheduler','lucide-react','clsx','tailwind-merge','class-variance-authority','@radix-ui/react-slot','radix-ui'].map(n=>{const f=fs.readdirSync(deps+'/'+n).find(x=>/^license/i.test(x));return f?n+'\n'+fs.readFileSync(deps+'/'+n+'/'+f,'utf8'):n}).join('\n\n') + ['src/components/liquid-glass','node_modules/@ui-sdk/core','node_modules/@ui-sdk/react'].map(p=>'\n'+p+'\n'+fs.readFileSync(p+'/LICENSE','utf8')).join('\n')
const entry=`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>知洲 · 山海行纪 V4.7 · 通用实验交互</title><style>${utilities}${fs.readFileSync('src/styles.css','utf8')}</style><body><div id="root"></div><script>${out.outputFiles[0].text.replace(/<\\\/script/ig,'<\\/script')}</script><!--${licenses.replaceAll('--','–')}--></body></html>`
fs.writeFileSync('知洲 · 山海行纪.html',entry)
console.log('V4.7 built',out.outputFiles[0].contents.length,'JS bytes')
}
build().catch(e=>{console.error(e);process.exitCode=1})
