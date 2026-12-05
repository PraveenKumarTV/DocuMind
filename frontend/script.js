const API='/api';
const sessionId=(()=>{let id=sessionStorage.getItem('documindSessionId');if(!id){id=crypto.randomUUID();sessionStorage.setItem('documindSessionId',id)}return id})();
let conversationId=null; let documents=[]; let selectedDocumentIds=new Set();
const previewUrls=new Map();
const $=id=>document.getElementById(id);

async function api(path, options={}) { const headers=new Headers(options.headers||{});headers.set('X-Documind-Session',sessionId);const response=await fetch(API+path,{...options,headers}); const data=await response.json().catch(()=>({success:false,error:'Invalid server response'})); if(!response.ok) throw new Error(data.error||'Request failed'); return data; }

function escapeHtml(value){const div=document.createElement('div');div.textContent=value;return div.innerHTML}
async function checkHealth(){try{const data=await api('/health');$('connectionDot').className=data.qdrant?.status==='ok'?'ok':'bad';$('connectionText').textContent=data.qdrant?.status==='ok'?'Connected to Qdrant Cloud':'Qdrant Cloud unavailable'}catch(error){$('connectionDot').className='bad';$('connectionText').textContent='Backend unavailable'}}

function updateScopeLabel(){const selectedCount=selectedDocumentIds.size;$('scopeLabel').textContent=selectedCount?`${selectedCount} selected document${selectedCount===1?'':'s'}`:'All files uploaded this session'}
async function loadDocuments(){try{const data=await api('/documents');documents=data.documents||[];const availableIds=new Set(documents.map(doc=>doc.id));selectedDocumentIds=new Set([...selectedDocumentIds].filter(id=>availableIds.has(id)));$('documentCount').textContent=documents.length;renderDocuments()}catch(error){$('uploadStatus').textContent=error.message}}
function renderStructuredInfo(info={}){return Object.entries(info).map(([key,value])=>{const label=key.replace(/([A-Z])/g,' $1').replace(/^./,char=>char.toUpperCase());const shown=Array.isArray(value)?(value.length?value:['Not found']).join(' · '):(value||'Not found');return `<div class="ocr-field"><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(String(shown))}</dd></div>`}).join('')}
function renderOcrDetails(doc){if(doc.fileType!=='image'&&typeof doc.ocrText!=='string')return '';const state=doc.ocrStatus||doc.status;const preview=doc.fileType==='image'?`<img class="ocr-preview" data-preview="${doc.id}" alt="Uploaded image ${escapeHtml(doc.filename)}">`:'';const info=doc.structuredInfo||{};const ocrError=doc.ocrError||doc.error;return `<details class="ocr-result" ${doc.status==='failed'?'open':''}><summary><span>OCR scan · ${escapeHtml(state)}</span>${ocrError?`<span class="ocr-inline-error">${escapeHtml(ocrError)}</span>`:''}</summary><div class="ocr-result-body">${preview}<section><h4>Structured information</h4><dl class="ocr-fields">${renderStructuredInfo(info)}</dl></section><section><div class="ocr-text-heading"><h4>Extracted text</h4><div><button type="button" data-copy-ocr="${doc.id}">Copy</button><button type="button" data-download-ocr="${doc.id}">Download</button></div></div><pre class="ocr-text">${escapeHtml(doc.ocrText||'No readable text was detected.')}</pre></section>${doc.fileType==='image'?`<button class="ocr-retry" type="button" data-retry-ocr="${doc.id}">Retry scanning</button>`:''}</div></details>`}
async function loadImagePreview(image){if(!image||previewUrls.has(image.dataset.preview))return;try{const response=await fetch(`${API}/documents/${encodeURIComponent(image.dataset.preview)}/preview`,{headers:{'X-Documind-Session':sessionId}});if(!response.ok)throw new Error('Image preview unavailable');const url=URL.createObjectURL(await response.blob());previewUrls.set(image.dataset.preview,url);image.src=url}catch{image.alt='Image preview unavailable'}}
function renderDocuments(){const list=$('documentList');const readyDocuments=documents.filter(doc=>doc.status==='completed');$('selectAllDocuments').disabled=!readyDocuments.length;$('clearDocumentSelection').disabled=!selectedDocumentIds.size;if(!documents.length){list.innerHTML='<p class="empty-documents">No documents uploaded in this session yet. Upload one to get started.</p>';updateScopeLabel();return}list.innerHTML=documents.map(doc=>`<div class="document-item ${selectedDocumentIds.has(doc.id)?'active':''}" data-id="${doc.id}"><input class="document-check" type="checkbox" ${selectedDocumentIds.has(doc.id)?'checked':''} ${doc.status!=='completed'?'disabled':''} aria-label="Include ${escapeHtml(doc.filename)}" title="${doc.status==='completed'?'Include this document in answers':'Available after processing completes'}"><div class="doc-meta"><span class="doc-name" title="${escapeHtml(doc.filename)}">${escapeHtml(doc.filename)}</span><span class="doc-status">${doc.status==='completed'?`${escapeHtml(doc.fileType||'document')} · ${doc.chunkCount} chunks${doc.ocrStatus?` · OCR ${escapeHtml(doc.ocrStatus)}`:''}`:`${doc.status}${doc.error?' — '+escapeHtml(doc.error):''}`}</span></div><button class="delete-doc" data-delete="${doc.id}" title="Delete document" aria-label="Delete ${escapeHtml(doc.filename)}">×</button>${renderOcrDetails(doc)}</div>`).join('');list.querySelectorAll('[data-preview]').forEach(loadImagePreview);updateScopeLabel()}

$('documentList').addEventListener('change',event=>{if(event.target.classList.contains('document-check')){const item=event.target.closest('.document-item');event.target.checked?selectedDocumentIds.add(item.dataset.id):selectedDocumentIds.delete(item.dataset.id);renderDocuments()}});
$('selectAllDocuments').addEventListener('click',()=>{selectedDocumentIds=new Set(documents.filter(doc=>doc.status==='completed').map(doc=>doc.id));renderDocuments()});
$('clearDocumentSelection').addEventListener('click',()=>{selectedDocumentIds.clear();renderDocuments()});
$('documentList').addEventListener('click',async event=>{const retry=event.target.closest('[data-retry-ocr]');if(retry){const id=retry.dataset.retryOcr;retry.disabled=true;retry.textContent='Scanning…';$('uploadStatus').textContent='Retrying OCR.space scan…';try{await api(`/documents/${id}/retry-ocr`,{method:'POST'});$('uploadStatus').textContent='Scanning complete';await loadDocuments()}catch(error){$('uploadStatus').textContent=error.message;await loadDocuments()}return}const copy=event.target.closest('[data-copy-ocr]');if(copy){const doc=documents.find(item=>item.id===copy.dataset.copyOcr);if(!doc)return;try{await navigator.clipboard.writeText(doc.ocrText||'');copy.textContent='Copied'}catch{$('uploadStatus').textContent='Clipboard access is unavailable in this browser'}return}const download=event.target.closest('[data-download-ocr]');if(download){const doc=documents.find(item=>item.id===download.dataset.downloadOcr);if(!doc)return;const url=URL.createObjectURL(new Blob([doc.ocrText||''],{type:'text/plain;charset=utf-8'}));const anchor=document.createElement('a');anchor.href=url;anchor.download=`${doc.filename.replace(/\.[^.]+$/,'')}-ocr.txt`;anchor.click();URL.revokeObjectURL(url);return}const button=event.target.closest('[data-delete]');if(!button)return;if(!confirm('Delete this document and all of its vectors?'))return;try{await api('/documents/'+button.dataset.delete,{method:'DELETE'});selectedDocumentIds.delete(button.dataset.delete);if(previewUrls.has(button.dataset.delete)){URL.revokeObjectURL(previewUrls.get(button.dataset.delete));previewUrls.delete(button.dataset.delete)}await loadDocuments()}catch(error){alert(error.message)}});

let uploadInProgress=false;
async function uploadFiles(files){if(uploadInProgress||!files.length)return;uploadInProgress=true;$('browseFiles').disabled=true;for(const file of files){const isImage=/\.(jpe?g|png|bmp|tiff?|gif|webp)$/i.test(file.name);$('uploadStatus').textContent=isImage?`Scanning ${file.name} with OCR.space…`:`Extracting and indexing ${file.name}…`;zone.classList.add('processing');const form=new FormData();form.append('pdf',file);try{await api('/documents/upload',{method:'POST',body:form});$('uploadStatus').textContent=isImage?'OCR scan complete':'Document processing complete';await loadDocuments()}catch(error){$('uploadStatus').textContent=error.message;await loadDocuments()}}zone.classList.remove('processing');$('browseFiles').disabled=false;uploadInProgress=false;$('fileInput').value=''}
const zone=$('uploadZone');$('browseFiles').onclick=()=>$('fileInput').click();$('fileInput').onchange=e=>uploadFiles([...e.target.files]);['dragenter','dragover'].forEach(name=>zone.addEventListener(name,e=>{e.preventDefault();zone.classList.add('dragging')}));['dragleave','drop'].forEach(name=>zone.addEventListener(name,e=>{e.preventDefault();zone.classList.remove('dragging')}));zone.addEventListener('drop',e=>uploadFiles([...e.dataTransfer.files]));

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
