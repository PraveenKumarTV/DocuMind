const API='/api';
const sessionId=(()=>{let id=sessionStorage.getItem('documindSessionId');if(!id){id=crypto.randomUUID();sessionStorage.setItem('documindSessionId',id)}return id})();
let conversationId=null; let documents=[]; let selectedDocumentIds=new Set();
const $=id=>document.getElementById(id);

async function api(path, options={}) { const headers=new Headers(options.headers||{});headers.set('X-Documind-Session',sessionId);const response=await fetch(API+path,{...options,headers}); const data=await response.json().catch(()=>({success:false,error:'Invalid server response'})); if(!response.ok) throw new Error(data.error||'Request failed'); return data; }

function escapeHtml(value){const div=document.createElement('div');div.textContent=value;return div.innerHTML}
async function checkHealth(){try{const data=await api('/health');$('connectionDot').className=data.qdrant?.status==='ok'?'ok':'bad';$('connectionText').textContent=data.qdrant?.status==='ok'?'Connected to Qdrant Cloud':'Qdrant Cloud unavailable'}catch(error){$('connectionDot').className='bad';$('connectionText').textContent='Backend unavailable'}}

function updateScopeLabel(){const selectedCount=selectedDocumentIds.size;$('scopeLabel').textContent=selectedCount?`${selectedCount} selected document${selectedCount===1?'':'s'}`:'All files uploaded this session'}
async function loadDocuments(){try{const data=await api('/documents');documents=data.documents||[];const availableIds=new Set(documents.map(doc=>doc.id));selectedDocumentIds=new Set([...selectedDocumentIds].filter(id=>availableIds.has(id)));$('documentCount').textContent=documents.length;renderDocuments()}catch(error){$('uploadStatus').textContent=error.message}}
function renderDocuments(){const list=$('documentList');const readyDocuments=documents.filter(doc=>doc.status==='completed');$('selectAllDocuments').disabled=!readyDocuments.length;$('clearDocumentSelection').disabled=!selectedDocumentIds.size;if(!documents.length){list.innerHTML='<p class="empty-documents">No PDFs uploaded in this session yet. Upload one to get started.</p>';updateScopeLabel();return}list.innerHTML=documents.map(doc=>`<div class="document-item ${selectedDocumentIds.has(doc.id)?'active':''}" data-id="${doc.id}"><input class="document-check" type="checkbox" ${selectedDocumentIds.has(doc.id)?'checked':''} ${doc.status!=='completed'?'disabled':''} aria-label="Include ${escapeHtml(doc.filename)}" title="${doc.status==='completed'?'Include this PDF in answers':'Available after processing completes'}"><div class="doc-meta"><span class="doc-name" title="${escapeHtml(doc.filename)}">${escapeHtml(doc.filename)}</span><span class="doc-status">${doc.status==='completed'?`${doc.chunkCount} chunks`:`${doc.status}${doc.error?' — '+escapeHtml(doc.error):''}`}</span></div><button class="delete-doc" data-delete="${doc.id}" title="Delete document" aria-label="Delete ${escapeHtml(doc.filename)}">×</button></div>`).join('');updateScopeLabel()}

$('documentList').addEventListener('change',event=>{if(event.target.classList.contains('document-check')){const item=event.target.closest('.document-item');event.target.checked?selectedDocumentIds.add(item.dataset.id):selectedDocumentIds.delete(item.dataset.id);renderDocuments()}});
$('selectAllDocuments').addEventListener('click',()=>{selectedDocumentIds=new Set(documents.filter(doc=>doc.status==='completed').map(doc=>doc.id));renderDocuments()});
$('clearDocumentSelection').addEventListener('click',()=>{selectedDocumentIds.clear();renderDocuments()});
$('documentList').addEventListener('click',async event=>{const button=event.target.closest('[data-delete]');if(!button)return;if(!confirm('Delete this document and all of its vectors?'))return;try{await api('/documents/'+button.dataset.delete,{method:'DELETE'});selectedDocumentIds.delete(button.dataset.delete);await loadDocuments()}catch(error){alert(error.message)}});

async function uploadFiles(files){for(const file of files){$('uploadStatus').textContent=`Uploading ${file.name}...`;const form=new FormData();form.append('pdf',file);try{await api('/documents/upload',{method:'POST',body:form});$('uploadStatus').textContent='Processing complete';await loadDocuments()}catch(error){$('uploadStatus').textContent=error.message}}$('fileInput').value=''}
const zone=$('uploadZone');$('browseFiles').onclick=()=>$('fileInput').click();$('fileInput').onchange=e=>uploadFiles([...e.target.files]);['dragenter','dragover'].forEach(name=>zone.addEventListener(name,e=>{e.preventDefault();zone.classList.add('dragging')}));['dragleave','drop'].forEach(name=>zone.addEventListener(name,e=>{e.preventDefault();zone.classList.remove('dragging')}));zone.addEventListener('drop',e=>uploadFiles([...e.dataTransfer.files].filter(f=>f.name.toLowerCase().endsWith('.pdf'))));

function renderAssistantMarkdown(text) {
  if (!window.marked || !window.DOMPurify) {
    const fallback = document.createElement('div');
    fallback.textContent = text;
    return fallback.innerHTML;
  }
  window.marked.setOptions({ gfm: true, breaks: false, mangle: false, headerIds: false });
  const rendered = window.marked.parse(text || '');
  return window.DOMPurify.sanitize(rendered, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['style', 'iframe', 'object', 'embed', 'form', 'input'],
    FORBID_ATTR: ['style', 'onerror', 'onclick', 'onload']
  });
}

function appendMessage(role,text,sources=[]){
  $('welcome').style.display='none';
  const div=document.createElement('div');
  div.className=`message ${role}`;
  const sourceHtml=sources?.length?`<div class="sources">${sources.map((s,i)=>`<button class="source" title="Source ${i+1}">📄 ${escapeHtml(s.filename)}${s.pageNumber?` · p. ${s.pageNumber}`:''}</button>`).join('')}</div>`:'';
  const body = role === 'assistant'
    ? `<div class="markdown-body">${renderAssistantMarkdown(text)}</div>`
    : escapeHtml(text);
  div.innerHTML=`<div class="bubble">${body}${sourceHtml}</div>`;
  $('messages').appendChild(div);
  $('chatPanel').querySelector('.messages').scrollTop=$('messages').scrollHeight;
}
function showTyping(){const div=document.createElement('div');div.id='typing';div.className='message assistant';div.innerHTML='<div class="bubble typing"><i></i><i></i><i></i></div>';$('messages').appendChild(div);$('messages').scrollTop=$('messages').scrollHeight}

$('chatForm').addEventListener('submit',async event=>{event.preventDefault();const input=$('questionInput');const question=input.value.trim();if(!question)return;appendMessage('user',question);input.value='';$('sendButton').disabled=true;showTyping();try{const data=await api('/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({question,conversationId,documentIds:selectedDocumentIds.size?[...selectedDocumentIds]:null})});conversationId=data.conversationId;$('typing')?.remove();appendMessage('assistant',data.answer,data.sources)}catch(error){$('typing')?.remove();appendMessage('assistant',`I couldn't complete that request: ${error.message}`)}finally{$('sendButton').disabled=false}});
$('questionInput').addEventListener('keydown',event=>{if(event.key==='Enter'&&!event.shiftKey){event.preventDefault();$('chatForm').requestSubmit()}});
function newChat(){conversationId=null;$('messages').innerHTML='';$('welcome').style.display='block';$('chatTitle').textContent='New conversation'}$('newChat').onclick=newChat;$('clearChat').onclick=newChat;
document.querySelectorAll('.suggestions button').forEach(button=>button.onclick=()=>{$('questionInput').value=button.textContent;$('chatForm').requestSubmit()});

const ragFeaturesDialog=$('ragFeaturesDialog');
$('ragFeaturesButton').addEventListener('click',()=>{
  if(typeof ragFeaturesDialog.showModal==='function')ragFeaturesDialog.showModal();
  else ragFeaturesDialog.setAttribute('open','');
});
$('closeRagFeatures').addEventListener('click',()=>ragFeaturesDialog.close?.()||ragFeaturesDialog.removeAttribute('open'));
ragFeaturesDialog.addEventListener('click',event=>{
  if(event.target===ragFeaturesDialog)ragFeaturesDialog.close?.();
});

checkHealth();loadDocuments();
