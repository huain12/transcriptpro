/* TranscriptPro - on-device transcript tools.
   Extraction strategy (in order):
   1. Optional self-hosted backend (Dashboard setting, stored locally)
   2. Invidious public instances (captions API)
   3. YouTube timedtext via public CORS proxies
   If all fail we say so honestly - results are never fabricated.
   Speech-to-text for caption-less videos needs the backend (Whisper). */
(function(){
'use strict';
var $=function(s){return document.querySelector(s)};
var $$=function(s){return Array.prototype.slice.call(document.querySelectorAll(s))};
var state={videoId:null,title:'',segments:[],lang:'',source:''};

/* ---------- theme ---------- */
var savedTheme=localStorage.getItem('tp-theme');
if(savedTheme)document.documentElement.setAttribute('data-theme',savedTheme);
$$('[data-theme-toggle]').forEach(function(b){b.addEventListener('click',function(){
  var cur=document.documentElement.getAttribute('data-theme')==='light'?'dark':'light';
  document.documentElement.setAttribute('data-theme',cur);
  localStorage.setItem('tp-theme',cur);
  var m=document.querySelector('meta[name="theme-color"]');
  if(m)m.setAttribute('content',cur==='light'?'#f4f6ff':'#070b1e');
});});

/* ---------- helpers ---------- */
function parseVideoId(input){
  if(!input)return null; input=input.trim();
  if(/^[A-Za-z0-9_-]{11}$/.test(input))return input;
  var m=input.match(/(?:youtube\.com\/(?:watch\?[^#]*v=|shorts\/|live\/|embed\/|v\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/);
  return m?m[1]:null;
}
function fmtTime(sec){sec=Math.max(0,Math.floor(sec));var h=Math.floor(sec/3600),m=Math.floor(sec%3600/60),s=sec%60;
  return (h?h+':':'')+String(m).padStart(2,'0')+':'+String(s).padStart(2,'0');}
function fmtSrt(sec){var ms=Math.round((sec%1)*1000);sec=Math.floor(sec);
  return String(Math.floor(sec/3600)).padStart(2,'0')+':'+String(Math.floor(sec%3600/60)).padStart(2,'0')+':'+String(sec%60).padStart(2,'0')+','+String(ms).padStart(3,'0');}
function esc(s){return s.replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]});}
function status(msg,type){var el=$('#status');if(!el)return;el.className='status show '+(type||'info');el.innerHTML=msg;}
function plainText(withTs){return state.segments.map(function(s){return (withTs?'['+fmtTime(s.start)+'] ':'')+s.text;}).join('\n');}
function fullText(){return state.segments.map(function(s){return s.text;}).join(' ').replace(/\s+/g,' ').trim();}
async function fetchText(url,timeout){
  var ctl=new AbortController();var t=setTimeout(function(){ctl.abort()},timeout||20000);
  try{var r=await fetch(url,{signal:ctl.signal});if(!r.ok)throw new Error('HTTP '+r.status);return await r.text();}
  finally{clearTimeout(t);}
}
var PROXIES=[
  function(u){return 'https://api.allorigins.win/raw?url='+encodeURIComponent(u);},
  function(u){return 'https://api.codetabs.com/v1/proxy?quest='+encodeURIComponent(u);},
  function(u){return 'https://cors.lol/?url='+encodeURIComponent(u);}
];
async function fetchViaProxies(url){
  var lastErr=null;
  for(var i=0;i<PROXIES.length;i++){
    try{var txt=await fetchText(PROXIES[i](url),25000);if(txt&&txt.length>20)return txt;}
    catch(e){lastErr=e;}
  }
  throw lastErr||new Error('All proxies failed');
}

/* ---------- video meta (title / thumbnail) ---------- */
async function loadMeta(id){
  state.title='';var img=$('#videoThumb'),t=$('#videoTitle'),meta=$('#videoMeta');
  if(img)img.src='https://i.ytimg.com/vi/'+id+'/hqdefault.jpg';
  try{
    var j=JSON.parse(await fetchText('https://noembed.com/embed?url='+encodeURIComponent('https://www.youtube.com/watch?v='+id)));
    if(j&&j.title){state.title=j.title;if(t)t.textContent=j.title;
      var d=$('#videoDur');if(d)d.textContent=(j.author_name?('By '+j.author_name):'');}
  }catch(e){if(t)t.textContent='YouTube video '+id;}
  if(meta)meta.classList.add('show');
}

/* ---------- extraction: backend ---------- */
async function viaBackend(id,lang){
  var base=(localStorage.getItem('tp-backend')||'').replace(/\/$/,'');
  if(!base)throw new Error('no-backend');
  var j=JSON.parse(await fetchText(base+'/api/transcript?video_id='+id+'&lang='+encodeURIComponent(lang),60000));
  if(!j.segments||!j.segments.length)throw new Error(j.detail||'Backend returned no transcript');
  if(j.title)state.title=j.title;
  return {segments:j.segments,lang:j.language||lang,source:'TranscriptPro backend'};
}
/* ---------- extraction: Invidious ---------- */
var INVIDIOUS=['https://yt.chocolatemoo53.com','https://inv.nadeko.net','https://invidious.tiekoetter.com','https://invidious.nerdvpn.de'];
function parseVtt(vtt){
  var segs=[],blocks=vtt.replace(/\r/g,'').split(/\n\n+/);
  blocks.forEach(function(b){
    var m=b.match(/(\d+):(\d+):(\d+)[.,](\d+)\s*-->\s*(\d+):(\d+):(\d+)[.,](\d+)[^\n]*\n([\s\S]*)/);
    if(!m)return;
    var start=+m[1]*3600+ +m[2]*60+ +m[3]+ +m[4]/1000;
    var end=+m[5]*3600+ +m[6]*60+ +m[7]+ +m[8]/1000;
    var text=m[9].replace(/<[^>]+>/g,'').replace(/\n/g,' ').trim();
    if(text)segs.push({start:start,duration:Math.max(.1,end-start),text:text});
  });
  return segs;
}
async function viaInvidious(id,lang){
  var lastErr=null;
  for(var i=0;i<INVIDIOUS.length;i++){
    try{
      var list=JSON.parse(await fetchText(INVIDIOUS[i]+'/api/v1/captions/'+id,18000));
      var caps=list.captions||[];
      if(!caps.length)throw new Error('No captions listed');
      var pick=null;
      if(lang!=='auto')pick=caps.filter(function(c){return (c.languageCode||'').indexOf(lang)===0;})[0];
      if(!pick)pick=caps.filter(function(c){return ['hi','ur','en'].indexOf((c.languageCode||'').slice(0,2))>-1;})[0]||caps[0];
      var vtt=await fetchText(INVIDIOUS[i]+pick.url,18000);
      var segs=parseVtt(vtt);
      if(!segs.length)throw new Error('Empty caption track');
      return {segments:segs,lang:pick.languageCode||'',source:'Invidious ('+INVIDIOUS[i].replace('https://','')+')'};
    }catch(e){lastErr=e;}
  }
  throw lastErr||new Error('Invidious unavailable');
}
/* ---------- extraction: timedtext via proxies ---------- */
function parseJson3(txt){
  var j=JSON.parse(txt),segs=[];
  (j.events||[]).forEach(function(ev){
    if(!ev.segs)return;
    var text=ev.segs.map(function(s){return s.utf8||'';}).join('').replace(/\n/g,' ').trim();
    if(text)segs.push({start:(ev.tStartMs||0)/1000,duration:(ev.dDurationMs||2000)/1000,text:text});
  });
  return segs;
}
async function viaTimedtext(id,lang){
  var langs=lang==='auto'?['hi','ur','en']:lang==='hi-en'?['hi','en']:lang==='ur-en'?['ur','en']:[lang];
  var lastErr=null;
  for(var i=0;i<langs.length;i++){
    try{
      var url='https://www.youtube.com/api/timedtext?v='+id+'&lang='+langs[i]+'&fmt=json3';
      var segs=parseJson3(await fetchViaProxies(url));
      if(segs.length)return {segments:segs,lang:langs[i],source:'YouTube captions'};
    }catch(e){lastErr=e;}
  }
  /* auto-generated track fallback */
  try{
    var url2='https://www.youtube.com/api/timedtext?v='+id+'&lang=en&kind=asr&fmt=json3';
    var segs2=parseJson3(await fetchViaProxies(url2));
    if(segs2.length)return {segments:segs2,lang:'en (auto)',source:'YouTube auto-captions'};
  }catch(e){lastErr=e;}
  throw lastErr||new Error('No caption track found');
}

/* ---------- main extract ---------- */
async function extract(){
  var input=$('#urlInput'),langSel=$('#langSelect'),btn=$('#extractBtn');
  var id=parseVideoId(input?input.value:'');
  if(!id){status('Please paste a valid YouTube video URL (watch, Shorts, Live or youtu.be link).','err');return;}
  var lang=langSel?langSel.value:'auto';
  state.videoId=id;state.segments=[];
  if(btn){btn.disabled=true;btn.textContent='Extracting…';}
  status('Fetching captions for video <b>'+esc(id)+'</b> …','info');
  loadMeta(id);
  var attempts=[['backend',viaBackend],['invidious',viaInvidious],['timedtext',viaTimedtext]];
  var errors=[];
  for(var i=0;i<attempts.length;i++){
    try{
      var res=await attempts[i][1](id,lang);
      state.segments=res.segments;state.lang=res.lang;state.source=res.source;
      renderTranscript();saveHistory();
      status('Transcript ready — '+res.segments.length+' lines, language: <b>'+esc(res.lang||'detected')+'</b>, source: '+esc(res.source)+'.','ok');
      if(btn){btn.disabled=false;btn.textContent='Get Transcript';}
      return;
    }catch(e){errors.push(attempts[i][0]+': '+e.message);}
  }
  if(btn){btn.disabled=false;btn.textContent='Get Transcript';}
  status('<b>Could not extract captions for this video.</b><br>'+
    'This usually means the video has no caption track, captions are disabled, or public caption services are temporarily unreachable from your network.<br>'+
    'Options: try another video, paste/upload a transcript below to use the AI tools, or connect the TranscriptPro backend (Dashboard) which adds speech-to-text for caption-less videos.<br>'+
    '<small>Details: '+esc(errors.join(' · '))+'</small>','err');
}

/* ---------- render / edit / search ---------- */
function renderTranscript(){
  var out=$('#transcriptOut');if(!out)return;
  var showTs=$('#tsToggle')?$('#tsToggle').checked:true;
  var q=($('#searchInput')?$('#searchInput').value:'').trim().toLowerCase();
  out.innerHTML=state.segments.map(function(s){
    var text=esc(s.text);
    if(q){var idx=s.text.toLowerCase().indexOf(q);
      if(idx>-1)text=esc(s.text.slice(0,idx))+'<mark>'+esc(s.text.slice(idx,idx+q.length))+'</mark>'+esc(s.text.slice(idx+q.length));}
    return '<div>'+(showTs?'<span class="ts">'+fmtTime(s.start)+'</span>':'')+text+'</div>';
  }).join('')||'<span style="color:var(--muted)">Your transcript will appear here.</span>';
  var wc=$('#wordCount');
  if(wc)wc.textContent=state.segments.length?fullText().split(/\s+/).length+' words · '+state.segments.length+' lines':'';
  var ed=$('#transcriptEdit');if(ed&&ed.style.display!=='none')ed.value=plainText(false);
}

/* ---------- downloads ---------- */
function download(name,content,type){
  var a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([content],{type:type||'text/plain;charset=utf-8'}));
  a.download=name;document.body.appendChild(a);a.click();
  setTimeout(function(){URL.revokeObjectURL(a.href);a.remove();},400);
}
function baseName(){return 'transcript-'+(state.videoId||'video');}
function needTranscript(){if(!state.segments.length){status('Extract or paste a transcript first.','err');return true;}return false;}
var downloaders={
  txt:function(){download(baseName()+'.txt',(state.title?state.title+'\n\n':'')+plainText($('#tsToggle')&&$('#tsToggle').checked));},
  srt:function(){download(baseName()+'.srt',state.segments.map(function(s,i){
    return (i+1)+'\n'+fmtSrt(s.start)+' --> '+fmtSrt(s.start+s.duration)+'\n'+s.text+'\n';}).join('\n'));},
  vtt:function(){download(baseName()+'.vtt','WEBVTT\n\n'+state.segments.map(function(s){
    return fmtSrt(s.start).replace(',','.')+' --> '+fmtSrt(s.start+s.duration).replace(',','.')+'\n'+s.text+'\n';}).join('\n'));},
  docx:function(){
    var html='<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"><head><meta charset="utf-8"><title>'+esc(state.title||'Transcript')+'</title></head><body><h1>'+esc(state.title||'Transcript')+'</h1>'+
      state.segments.map(function(s){return '<p><b>['+fmtTime(s.start)+']</b> '+esc(s.text)+'</p>';}).join('')+'</body></html>';
    download(baseName()+'.doc',html,'application/msword');},
  pdf:function(){window.print();}
};

/* ---------- on-device AI (extractive, honest) ---------- */
var STOP=('the a an and or but if then else of at by for with about into through after over between out against during without before under around among is are was were be been being have has had do does did will would shall should can could may might must i you he she it we they this that these those am an as to in on from not no yes so very just also more most other some such only own same than too can will don should now hai hain ka ki ke ko se mein ne par aur ya bhi tha thi thay ho kar kya nahi ye woh is us ek do teen').split(/\s+/);
function sentences(text){
  return text.replace(/\s+/g,' ').match(/[^.!?।]+[.!?।]+/g)||[text];
}
function wordFreq(text){
  var f={};text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu,' ').split(/\s+/).forEach(function(w){
    if(w.length>2&&STOP.indexOf(w)===-1)f[w]=(f[w]||0)+1;});
  return f;
}
function topKeywords(text,n){
  var f=wordFreq(text);
  return Object.keys(f).sort(function(a,b){return f[b]-f[a];}).slice(0,n||15)
    .map(function(w){return {word:w,count:f[w]};});
}
function summarize(text,maxSent){
  var sents=sentences(text).map(function(s){return s.trim();}).filter(function(s){return s.split(/\s+/).length>4;});
  if(sents.length<=maxSent)return sents.join(' ');
  var f=wordFreq(text);
  var scored=sents.map(function(s,i){
    var score=0;s.toLowerCase().split(/\s+/).forEach(function(w){score+=f[w.replace(/[^\p{L}\p{N}]/gu,'')]||0;});
    return {s:s,i:i,score:score/Math.sqrt(s.split(/\s+/).length)};
  });
  return scored.sort(function(a,b){return b.score-a.score;}).slice(0,maxSent)
    .sort(function(a,b){return a.i-b.i;}).map(function(x){return x.s;}).join(' ');
}
function keyPoints(text){
  var sents=sentences(text).map(function(s){return s.trim();}).filter(function(s){return s.length>40;});
  var f=wordFreq(text);
  return sents.map(function(s){var sc=0;s.toLowerCase().split(/\s+/).forEach(function(w){sc+=f[w.replace(/[^\p{L}\p{N}]/gu,'')]||0;});return{s:s,sc:sc};})
    .sort(function(a,b){return b.sc-a.sc;}).slice(0,8).map(function(x){return '• '+x.s;}).join('\n');
}
function chapters(){
  if(!state.segments.length)return 'Extract a transcript first.';
  var total=state.segments[state.segments.length-1].start+state.segments[state.segments.length-1].duration;
  var step=Math.max(60,total/8),out=[],next=0;
  state.segments.forEach(function(s){
    if(s.start>=next){out.push(fmtTime(s.start)+' — '+s.text.split(/\s+/).slice(0,7).join(' ')+'…');next+=step;}
  });
  return out.join('\n');
}
function faqs(text){
  var kws=topKeywords(text,5),sum=summarize(text,3);
  return kws.map(function(k){
    return 'Q: What does the video say about "'+k.word+'"?\nA: It is mentioned '+k.count+' times. Key context: '+
      (sentences(text).filter(function(s){return s.toLowerCase().indexOf(k.word)>-1;})[0]||sum).trim();
  }).join('\n\n');
}
function blogPost(text){
  var title=state.title||'Video Summary';
  var kws=topKeywords(text,6).map(function(k){return k.word;});
  return '# '+title+'\n\n'+summarize(text,5)+'\n\n## Key Points\n'+keyPoints(text)+
    '\n\n## Topics Covered\n'+kws.map(function(k){return '- '+k;}).join('\n')+
    '\n\n## Chapters\n'+chapters()+'\n\n## FAQ\n'+faqs(text);
}
function runAI(kind){
  if(needTranscript())return;
  var text=fullText(),out=$('#aiOut');if(!out)return;
  var map={summary:function(){return summarize(text,6);},
    points:function(){return keyPoints(text);},
    keywords:function(){return topKeywords(text,20).map(function(k){return k.word+' ('+k.count+')';}).join(', ');},
    chapters:chapters,
    faq:function(){return faqs(text);},
    blog:function(){return blogPost(text);}};
  out.textContent=(map[kind]||map.summary)();
}

/* ---------- translation (MyMemory free API) ---------- */
async function translate(){
  if(needTranscript())return;
  var target=$('#translateTo')?$('#translateTo').value:'en';
  var out=$('#translateOut'),btn=$('#translateBtn');
  var text=fullText();
  var chunks=[];for(var i=0;i<text.length;i+=450)chunks.push(text.slice(i,i+450));
  if(btn){btn.disabled=true;btn.textContent='Translating…';}
  if(out)out.textContent='Translating '+chunks.length+' part(s) via MyMemory…';
  try{
    var results=[];
    for(var c=0;c<chunks.length;c++){
      var url='https://api.mymemory.translated.net/get?q='+encodeURIComponent(chunks[c])+'&langpair=autodetect|'+target;
      var j=JSON.parse(await fetchText(url,30000));
      if(!j.responseData||!j.responseData.translatedText||/MYMEMORY WARNING/i.test(j.responseData.translatedText))throw new Error('Free translation quota for your network is used up for today');
      results.push(j.responseData.translatedText);
      if(out)out.textContent=results.join(' ');
    }
    status('Translation complete ('+target+'). Machine translation — review before publishing.','ok');
  }catch(e){
    if(out)out.textContent='Translation failed: '+e.message+'. The free MyMemory quota may be exhausted for today; try again later or use the backend.';
  }
  if(btn){btn.disabled=false;btn.textContent='Translate Transcript';}
}

/* ---------- history / dashboard ---------- */
function saveHistory(){
  try{
    var h=JSON.parse(localStorage.getItem('tp-history')||'[]');
    h.unshift({id:state.videoId,title:state.title||state.videoId,lang:state.lang,lines:state.segments.length,at:new Date().toISOString()});
    localStorage.setItem('tp-history',JSON.stringify(h.slice(0,50)));
    localStorage.setItem('tp-last',JSON.stringify(state));
  }catch(e){}
  renderDashboard();
}
function renderDashboard(){
  var el=$('#historyList');if(!el)return;
  var h=[];try{h=JSON.parse(localStorage.getItem('tp-history')||'[]');}catch(e){}
  el.innerHTML=h.length?h.map(function(x){
    return '<div class="row" style="justify-content:space-between;border-bottom:1px solid var(--border);padding:10px 0">'+
      '<span><b>'+esc(x.title)+'</b><br><small style="color:var(--muted)">'+esc(x.id)+' · '+esc(x.lang||'')+' · '+x.lines+' lines · '+new Date(x.at).toLocaleString()+'</small></span>'+
      '<a class="btn small ghost" href="generator.html?v='+esc(x.id)+'">Open</a></div>';
  }).join(''):'<p style="color:var(--muted)">No transcripts yet. Extract your first video on the Generator page.</p>';
  var c=$('#statCount');if(c)c.textContent=h.length;
}

/* ---------- paste / upload fallback ---------- */
function importText(text){
  var lines=text.split(/\n+/).map(function(l){return l.trim();}).filter(Boolean);
  state.segments=lines.map(function(l,i){
    var m=l.match(/^\[?(\d+):(\d+)(?::(\d+))?\]?\s*(.*)$/);
    if(m&&m[4]){var start=m[3]!==undefined?(+m[1]*3600+ +m[2]*60+ +m[3]):(+m[1]*60+ +m[2]);
      return {start:start,duration:4,text:m[4]};}
    return {start:i*4,duration:4,text:l};
  });
  state.source='Pasted/uploaded text';state.lang='manual';
  renderTranscript();
  status('Imported '+state.segments.length+' lines. AI tools and downloads are ready.','ok');
}

/* ---------- wire up ---------- */
document.addEventListener('DOMContentLoaded',function(){
  var btn=$('#extractBtn');if(btn)btn.addEventListener('click',extract);
  var url=$('#urlInput');
  if(url){url.addEventListener('keydown',function(e){if(e.key==='Enter')extract();});
    var q=new URLSearchParams(location.search).get('v');
    if(q){url.value='https://www.youtube.com/watch?v='+q;extract();}}
  var ts=$('#tsToggle');if(ts)ts.addEventListener('change',renderTranscript);
  var search=$('#searchInput');if(search)search.addEventListener('input',renderTranscript);
  $$('[data-download]').forEach(function(b){b.addEventListener('click',function(){
    if(needTranscript())return;downloaders[b.getAttribute('data-download')]();});});
  var copy=$('#copyBtn');
  if(copy)copy.addEventListener('click',function(){
    if(needTranscript())return;
    navigator.clipboard.writeText(plainText($('#tsToggle')&&$('#tsToggle').checked))
      .then(function(){status('Transcript copied to clipboard.','ok');})
      .catch(function(){status('Copy failed — select the text manually.','err');});
  });
  var edit=$('#editBtn');
  if(edit)edit.addEventListener('click',function(){
    var ed=$('#transcriptEdit'),out=$('#transcriptOut');
    if(ed.style.display==='none'||!ed.style.display){ed.value=plainText(false);ed.style.display='block';out.style.display='none';edit.textContent='Done Editing';}
    else{importText(ed.value);ed.style.display='none';out.style.display='block';edit.textContent='Edit Transcript';}
  });
  $$('[data-ai]').forEach(function(b){b.addEventListener('click',function(){runAI(b.getAttribute('data-ai'));});});
  var tb=$('#translateBtn');if(tb)tb.addEventListener('click',translate);
  var imp=$('#importBtn');
  if(imp)imp.addEventListener('click',function(){
    var t=$('#importText');if(t&&t.value.trim())importText(t.value);
    else status('Paste transcript text first.','err');});
  var file=$('#importFile');
  if(file)file.addEventListener('change',function(){
    var f=file.files[0];if(!f)return;
    f.text().then(function(t){
      if(/\.vtt$/i.test(f.name)){state.segments=parseVtt(t);state.source='Uploaded VTT';renderTranscript();status('VTT imported: '+state.segments.length+' lines.','ok');}
      else if(/\.srt$/i.test(f.name)){state.segments=parseVtt('WEBVTT\n\n'+t.replace(/,/g,'.'));state.source='Uploaded SRT';renderTranscript();status('SRT imported: '+state.segments.length+' lines.','ok');}
      else importText(t);
    });
  });
  /* restore last transcript on tool pages */
  try{
    var last=JSON.parse(localStorage.getItem('tp-last')||'null');
    if(last&&last.segments&&last.segments.length&&$('#transcriptOut')&&!new URLSearchParams(location.search).get('v')){
      state=last;renderTranscript();
      var t=$('#videoTitle');if(t&&state.title)t.textContent=state.title;
      var img=$('#videoThumb');if(img&&state.videoId)img.src='https://i.ytimg.com/vi/'+state.videoId+'/hqdefault.jpg';
      var meta=$('#videoMeta');if(meta&&state.videoId)meta.classList.add('show');
    }
  }catch(e){}
  /* backend setting */
  var be=$('#backendUrl');
  if(be){be.value=localStorage.getItem('tp-backend')||'';
    var save=$('#backendSave');
    if(save)save.addEventListener('click',function(){
      localStorage.setItem('tp-backend',be.value.trim());
      status(be.value.trim()?'Backend saved. Extraction will try it first.':'Backend cleared.','ok');});
  }
  renderDashboard();
  var year=$('#year');if(year)year.textContent=new Date().getFullYear();
});
})();
