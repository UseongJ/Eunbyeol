// ==UserScript==
// @name         ChatGPT Eunbyeol Image Restorer
// @namespace    eunbyeol
// @version      0.4.7
// @description  Restore persona images in live responses and reopened conversations
// @match        https://chatgpt.com/*
// @match        https://chat.openai.com/*
// @grant        unsafeWindow
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @connect      eunbyeol.pages.dev
// @sandbox      JavaScript
// @run-at       document-start
// @noframes
// @updateURL    https://raw.githubusercontent.com/UseongJ/Eunbyeol/main/eunbyeol.meta.js
// @downloadURL  https://raw.githubusercontent.com/UseongJ/Eunbyeol/main/eunbyeol.user.js
// ==/UserScript==
(() => {
    'use strict';
    const DEBUG = false;
    const WIDTH = 1276;
    const BASE = 'https://eunbyeol.pages.dev/';
    const CLASS = 'eunbyeol-restored-image';
    const PAGE = unsafeWindow;
    const STATES = new Set('기본 감탄 걱정 고민 기쁨 놀람 당황 도도함 만족 못마땅함 미소 부끄러움 분노 사과 설명 슬픔 아쉬움 업무중 의기양양 자신감 장난 진지함 츤데레 한숨'.split(' '));
    const log = (...a) => { if (DEBUG) console.log('[Eunbyeol]', ...a); };
    const warn = (...a) => console.warn('[Eunbyeol]', ...a);
    const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
    const routeId = () => location.pathname.match(/\/c\/([0-9a-f-]{36})(?:\/|$)/i)?.[1] || null;
    const validId = x => typeof x === 'string' && uuid.test(x) ? x : null;
    const key = id => 'eunbyeol:v3:' + id;
    const norm = s => String(s || '').replace(/[*_\x60#]/g, '').replace(/\s+/g, ' ').trim();
    function images(text) {
        text = String(text || '');
        const re = /^\s*!\[[^\]\r\n]*\]\((https:\/\/eunbyeol\.pages\.dev\/[^)\s]+\.png)\)[ \t]*$/gm;
        const matches = []; let m;
        const fences = [...text.matchAll(/^\s*(\x60{3,}|~~~+).*$/gm)].map(x=>x.index);
        while ((m = re.exec(text))) {
            if (fences.filter(i=>i<m.index).length % 2) continue;
            try {
                const u = new URL(m[1]);
                const state = decodeURIComponent(u.pathname).slice(1,-4);
                if (u.origin !== BASE.slice(0,-1) || u.search || u.hash || !STATES.has(state)) continue;
                matches.push({state,start:m.index,end:re.lastIndex});
            } catch {}
        }
        return matches.map((m,i)=>({state:m.state, slot:i,
            top:!text.slice(0,m.start).trim(),
            preview:norm(text.slice(m.end,matches[i+1]?.start)).slice(0,80),
            messagePreview:norm(text.replace(re,'')).slice(0,80),
            tail:!text.slice(m.end).trim()}));
    }
    function header(text) { return images(text)[0] || null; }
    function read(id) {
        if (!validId(id)) return [];
        try {
            const rows = GM_getValue(key(id), []);
            return Array.isArray(rows) ? rows.filter(r => STATES.has(r?.state) && typeof r.preview === 'string') : [];
        } catch { return []; }
    }
    function save(id, rows) {
        if (!validId(id) || !rows.length) return;
        try {
            const old = read(id);
            for (const r of rows) {
                const i = old.findIndex(o => r.mid ? (o.mid === r.mid && (o.slot||0)===(r.slot||0)) || (!o.mid && o.state === r.state && o.preview.slice(0,16) === r.preview.slice(0,16)) : !o.mid && o.preview === r.preview && o.state === r.state);
                if (i >= 0) old[i] = {...old[i], ...r};
                else old.push(r);
            }
            GM_setValue(key(id), old.slice(-1000));
            log('Saved records:', rows.map(r=>({state:r.state,slot:r.slot,hasId:!!r.mid})));
        } catch (e) { warn('Storage error:', e); }
    }
    const cache = new Map();
    function load(state) {
        if (cache.has(state)) return cache.get(state);
        const p = new Promise((resolve, reject) => GM_xmlhttpRequest({
            method: 'GET', url: BASE + encodeURIComponent(state) + '.png',
            responseType: 'blob', anonymous: true, timeout: 10000,
            onload: async res => {
                try {
                    if (res.status !== 200) throw new Error('HTTP ' + res.status);
                    const b = await createImageBitmap(res.response);
                    const c = document.createElement('canvas');
                    c.width = Math.min(WIDTH, b.width);
                    c.height = Math.round(c.width * b.height / b.width);
                    c.getContext('2d').drawImage(b, 0, 0, c.width, c.height);
                    b.close(); resolve(c);
                } catch (e) { reject(e); }
            }, onerror: () => reject(new Error('Download failed')),
            ontimeout: () => reject(new Error('Download timeout'))
        }));
        cache.set(state, p);
        if (cache.size > 6) cache.delete(cache.keys().next().value);
        p.catch(() => { if (cache.get(state) === p) cache.delete(state); });
        return p;
    }
    const root = () => document.querySelector('main, [role="main"]') || document.body;
    const selector = 'p,h1,h2,h3,h4,h5,h6,li,div';
    const snapshot = () => new WeakSet(root()?.querySelectorAll(selector) || []);
    function blocked(el) {
        return el.closest('pre,code,textarea,button,[contenteditable="true"],[data-message-author-role="user"],.' + CLASS);
    }
    function findTarget(r, existing) {
        const area=root(); if (!area) return null;
        const mid=validId(r.mid);
        const exact=mid && (
            area.querySelector('[data-response-body="'+mid+'"]') ||
            area.querySelector('[data-message-author-role="assistant"][data-message-id="'+mid+'"]') ||
            area.querySelector('[data-chatgpt-assistant-response][data-chatgpt-search-message-ids~="'+mid+'"] [data-response-body]') ||
            area.querySelector('[data-chatgpt-selection-message-id="'+mid+'"]') ||
            area.querySelector('[data-message-id="'+mid+'"]')
        );
        const scope=exact || area;
        const needle=norm(r.preview).slice(0,32);
        if (exact && (r.top || r.slot==null || r.tail)) return exact;
        if (!needle) return null;
        const hits=[];
        for (const el of scope.querySelectorAll(selector)) {
            if ((!exact && existing?.has(el)) || blocked(el)) continue;
            if (!exact && !el.closest('[data-chatgpt-assistant-response],[data-message-author-role="assistant"],[data-response-body]')) continue;
            if (el.tagName==='DIV' && el.querySelector(selector)) continue;
            if (norm(el.textContent).startsWith(needle)) hits.push(el);
        }
        if(hits.length===1){
            const hit=hits[0];
            if(r.top || r.slot==null)return hit.closest('[data-response-body],[data-message-author-role="assistant"]')||hit;
            return hit;
        }
        if(exact && !r.top && !r.tail){
            const headingNeedle=needle.split(' ').slice(0,4).join(' ');
            const headings=[...scope.querySelectorAll('h1,h2,h3,h4,h5,h6')].filter(el=>!blocked(el)&&norm(el.textContent).startsWith(headingNeedle)&&headingNeedle.length>=8);
            if(headings.length===1)return headings[0];
        }
        return null;
    }
    function marker(r) { return (r.mid || r.state + ':' + r.preview) + ':' + (r.slot||0); }
    function mount(target, r) {
        if (!target?.isConnected) return false;
        const token = marker(r);
        log('Mount attempt:',r.state,r.slot,target.tagName);
        if ([...document.querySelectorAll('.'+CLASS)].some(e=>e.dataset.eunbyeolKey===token)) return true;
        const before = target.previousElementSibling;
        const native = [...target.querySelectorAll('img'), ...(before?.matches('img') ? [before] : [])];
        if (native.some(im => im.complete && im.naturalWidth && header('![](' + im.src + ')')?.state === r.state)) return true;
        const wrap = document.createElement('div');
        wrap.className = CLASS;
        wrap.dataset.eunbyeolKey = token;
        wrap.dataset.eunbyeolPreview = r.state+':'+norm(r.preview).slice(0,16);
        wrap.style.cssText = 'display:block;width:'+WIDTH+'px;max-width:100%;aspect-ratio:1276/704;margin:0 0 14px;border-radius:10px;overflow:hidden;';
        const canvas = document.createElement('canvas');
        canvas.style.cssText = 'display:block;width:100%;height:auto;';
        canvas.setAttribute('role','img'); canvas.setAttribute('aria-label','은별: '+r.state);
        let wanted = false, seq = 0;
        const draw = async () => {
            const n = ++seq;
            try {
                const source = await load(r.state);
                if (!wrap.isConnected || !wanted || n !== seq) return;
                canvas.width = source.width; canvas.height = source.height;
                canvas.getContext('2d').drawImage(source,0,0);
                if (!canvas.isConnected) wrap.append(canvas);
                log('Image applied:',r.state);
            } catch (e) { warn('Image error:',e); }
        };
        if (r.tail && !r.top) target.append(wrap); else target.before(wrap);
        if (viewport) {
            viewportJobs.set(wrap, visible => {
                wanted = visible;
                if (visible) void draw();
                else { seq++; canvas.remove(); canvas.width = canvas.height = 0; }
            });
            viewport.observe(wrap);
        } else { wanted = true; void draw(); }
        return true;
    }
    const viewportJobs = new WeakMap();
    const viewport = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
        for (const e of entries) {
            if (!e.target.isConnected) { viewport.unobserve(e.target); continue; }
            viewportJobs.get(e.target)?.(e.isIntersecting);
        }
    }, {rootMargin:'600px 0px'}) : null;
    let restoreTimer=0, activeRoute=null, records=[];
    function restoreOnce(id) {
        if (!id || id!==routeId()) return;
        if (activeRoute!==id) { activeRoute=id; records=read(id); }
        const area=root(); if (!area) return;
        const mounted=new Set([...area.querySelectorAll('.'+CLASS)].map(e=>e.dataset.eunbyeolKey));
        for (const r of records) {
            if (mounted.has(marker(r))) continue;
            const t=findTarget(r,null); if(t) mount(t,r);
        }
    }
    function scheduleRestore(id=routeId()) {
        if (!id) return;
        activeRoute=id; records=read(id);
        clearTimeout(restoreTimer);
        restoreTimer=setTimeout(()=>{restoreTimer=0;restoreOnce(id);},250);
    }
    let observer;
    function watchDOM() {
        if(observer) return;
        observer=new MutationObserver(changes=>{
            for(const c of changes) for(const n of c.removedNodes) if(n.nodeType===1){if(n.matches?.('.'+CLASS))viewport?.unobserve(n);for(const w of n.querySelectorAll?.('.'+CLASS)||[])viewport?.unobserve(w);}
            if (!changes.some(c=>[...c.addedNodes,...c.removedNodes].some(n=>n.nodeType===1 && !n.closest?.('.'+CLASS) && !n.matches?.('.'+CLASS)))) return;
            if (!restoreTimer) restoreTimer=setTimeout(()=>{restoreTimer=0;restoreOnce(routeId());},350);
        });
        if(root()) observer.observe(root(),{childList:true,subtree:true});
    }
    function collectHistory(data) {
        const map = data?.mapping;
        if (!map || typeof map !== 'object') return [];
        let nodes = [];
        if (data.current_node && map[data.current_node]) {
            const seen = new Set(); let n = data.current_node;
            while (n && map[n] && !seen.has(n)) { seen.add(n); nodes.push(map[n]); n = map[n].parent; }
            nodes.reverse();
        } else return [];
        return nodes.flatMap(n => {
            const m = n.message;
            if (m?.author?.role !== 'assistant') return [];
            const text = m.content?.parts?.find(x => typeof x === 'string');
            return images(text).map(h=>({...h,mid:validId(m.id)||validId(n.id)}));
        });
    }
    async function inspectHistory(response,id) {
        try {
            const data = await response.json();
            const rows = collectHistory(data);
            log('History extracted:',rows.map(r=>r.state));
            if (rows.length) { save(id,rows); log('History recovered:',rows.length); }
            if (routeId() === id) scheduleRestore(id);
        } catch (e) { warn('History inspection failed:',e); }
    }
    let progress=null;
    function showProgress(state) {
        if (!document.body) return;
        if (!progress) {
            progress=document.createElement('div');
            progress.className='eunbyeol-progress';
            progress.style.cssText='position:fixed;left:20px;bottom:100px;width:360px;max-width:32vw;z-index:1000;pointer-events:none;border-radius:10px;overflow:hidden;display:block;';
            document.body.append(progress);
        }
        const box=progress;
        if(box.dataset.state===state)return;
        box.dataset.state=state;
        load(state).then(source=>{
            if(progress!==box || box.dataset.state!==state) return;
            const c=document.createElement('canvas');
            c.width=Math.min(720,source.width);
            c.height=Math.round(c.width*source.height/source.width);
            c.style.cssText='display:block;width:100%;height:auto;border-radius:10px;';
            c.setAttribute('role','img');c.setAttribute('aria-label','은별: '+state);
            c.getContext('2d').drawImage(source,0,0,c.width,c.height);
            box.replaceChildren(c);
        }).catch(e=>warn('Progress image error:',e));
    }
    function clearProgress(){
        progress?.remove();progress=null;
    }
    async function inspectStream(response,existing,initialId) {
        if (!response.body) return;
        const reader=response.body.getReader(), decoder=new TextDecoder();
        let buffer='', text='', mid=null,id=initialId,role=null, received=0;
        const rows=[];
        let eventCount=0, imageChunks=0, textPatches=0, lastSignature='';
        let liveTimer=0, liveRows=[], liveStarted=0;
        const liveMounted=new Set();
        function tryLive(){
            liveTimer=0;
            if ((id||initialId) && routeId() && (id||initialId)!==routeId()) return;
            let pending=false;
            for(const r of liveRows){
                if(liveMounted.has(marker(r)))continue;
                const t=findTarget(r,existing);
                if(t && mount(t,r))liveMounted.add(marker(r));
                else pending=true;
            }
            if(pending && performance.now()-liveStarted<15000)liveTimer=setTimeout(tryLive,120);
        }
        function queueLive(){
            if(role!=='assistant'||!mid)return;
            const found=images(text);
            const signature=found.map(h=>h.state+':'+h.slot).join(',');
            if(signature!==lastSignature){lastSignature=signature;log('Live extracted:',signature||'(none)');}
            if(!found.length)return;
            clearProgress();
            for(const h of found)void load(h.state).catch(()=>{});
            liveRows=found.filter(h=>h.top || h.preview.length>=24).map(h=>({...h,mid,tail:false}));
            if(!liveStarted)liveStarted=performance.now();
            if(!liveTimer)liveTimer=setTimeout(tryLive,30);
        }
        function flush(){if(role==='assistant' && mid){const found=images(text);log('Message flush:',{chars:text.length,hasHost:text.includes('eunbyeol.pages.dev'),states:found.map(h=>h.state)});rows.push(...found.map(h=>({...h,mid})));}text='';}
        function remember(obj){
            if(!obj||typeof obj!=='object')return;
            id=validId(obj.conversation_id)||id;
            const m=obj.message;if(!m)return;
            const next=validId(m.id);
            if(next && next!==mid){flush();clearTimeout(liveTimer);liveTimer=0;liveRows=[];liveStarted=0;mid=next;role=m.author?.role;}
            if(m.author?.role)role=m.author.role;
            if(role==='tool')showProgress('업무중');
            if(role==='assistant' && typeof m.content?.parts?.[0]==='string'){text=m.content.parts[0];queueLive();}
        }
        showProgress('고민');
        try {
            while(received<32*1024*1024){
                const {value,done}=await reader.read();if(done)break;
                received+=value.byteLength;buffer+=decoder.decode(value,{stream:true});
                const lines=buffer.split('\n');buffer=lines.pop()||'';
                for(const line of lines){
                    if(!line.startsWith('data:'))continue;
                    const raw=line.slice(5).trim();if(raw==='[DONE]')continue;
                    let event;try{event=JSON.parse(raw);}catch{continue;}
                    eventCount++;if(raw.includes('eunbyeol.pages.dev'))imageChunks++;
                    remember(event);remember(event.v);
                    for(const p of Array.isArray(event.v)?event.v:[event]){
                        if(p.p==='')remember(p.v);
                        if(p.p==='/conversation_id')id=validId(p.v)||id;
                        if(role==='assistant' && p.p==='/message/content/parts/0' && typeof p.v==='string'){
                            textPatches++;if(p.o==='append')text+=p.v;else if(['replace','add'].includes(p.o))text=p.v;
                            if(text.length>1000000)text=text.slice(0,1000000);
                            queueLive();
                        }
                    }
                }
            }
        }catch(e){warn('Stream error:',e);}
        finally{
            clearTimeout(liveTimer);flush();clearProgress();reader.cancel().catch(()=>{});
            id=id||routeId();
            log('Stream summary:',{eventCount,imageChunks,textPatches,hasConversationId:!!id,routeMatches:id===routeId(),states:rows.map(r=>r.state)});
            if(id&&rows.length){save(id,rows);scheduleRestore(id);}
            if(id===routeId())for(const r of rows){const t=findTarget(r,existing);log('Final target:',r.state,r.slot,!!t);if(t)mount(t,r);}
        }
    }
    const originalFetch=PAGE.fetch;
    if (typeof originalFetch!=='function') { warn('Fetch unavailable'); return; }
    function wrappedFetch(...args) {
        let mode='', id=null, existing;
        try {
            const req=args[0], u=new URL(typeof req==='string'?req:req.url||String(req),location.href);
            const method=(args[1]?.method||req?.method||'GET').toUpperCase();
            if(u.origin===location.origin) {
                if(method==='POST' && u.pathname.endsWith('/conversation')) {
                    mode='stream'; id=routeId(); existing=snapshot();
                } else if(method==='GET') {
                    id=validId(u.pathname.match(/\/conversation\/([0-9a-f-]{36})\/?$/i)?.[1]);
                    if(id) mode='history';
                }
            }
        } catch { mode=''; }
        let pendingBox=null;
        if(mode==='stream'){
            showProgress('고민');
            pendingBox=progress;
        }
        const clearPending=()=>{if(pendingBox && progress===pendingBox)clearProgress();};
        let result;
        try { result=Reflect.apply(originalFetch,PAGE,args); }
        catch(e){clearPending();throw e;}
        if(mode) result.then(res=>{
            if(!res.ok){clearPending();return;}
            const type=res.headers.get('content-type')||'';
            if(mode==='stream'){
                if(type.includes('text/event-stream') && res.body){
                    log('Stream connected'); void inspectStream(res.clone(),existing,id);
                } else clearPending();
            }
            if(mode==='history' && type.includes('json')) { log('History connected'); void inspectHistory(res.clone(),id); }
        }).catch(e=>{clearPending();warn('Inspection error:',e);});
        return result;
    }
    wrappedFetch.__eunbyeolWrapped=true;
    PAGE.fetch=wrappedFetch;
    log('Initialized v0.4.7; Fetch hook:',PAGE.fetch.__eunbyeolWrapped===true);
    const onRoute=()=>{ const id=routeId(); if(id!==activeRoute) { activeRoute=id; clearTimeout(restoreTimer); restoreTimer=0; if(id) scheduleRestore(id); } };
    PAGE.addEventListener('popstate',onRoute);
    try { PAGE.navigation?.addEventListener('navigatesuccess',onRoute); } catch {}
    const start=()=>{scheduleRestore();watchDOM();for(const state of ['고민','업무중'])void load(state).catch(()=>{});};
    if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',start,{once:true});
    else start();
})();
